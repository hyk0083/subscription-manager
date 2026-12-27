import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Checkbox,
  Col,
  Collapse,
  Empty,
  Form,
  Input,
  List,
  Modal,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import type { TableColumnsType } from "antd";
import {
  CopyOutlined,
  EyeOutlined,
  HistoryOutlined,
  LinkOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
} from "@ant-design/icons";
import { RuleEditor } from "./RuleEditor";
import type {
  Link,
  Override,
  Plan,
  Preview,
  RequestFn,
  Rule,
  Workspace,
} from "./routing-types";
import "./routing.css";

const { Text, Title } = Typography;
type HistoryItem = { id: string; createdAt: string; count: number };
type Props = {
  isAdmin: boolean;
  request: RequestFn;
  onChanged: () => void;
  legacy?: React.ReactNode;
};
type CompatibleLink = Link & { compatibility?: { output: number; skipped: { protocol: string; count: number }[]; warnings: string[] } };

const clientLabels: Record<string, string> = {
  OPENCLASH: "Home OpenClash",
  SURGE_MAC: "Surge Mac",
  SURGE_IOS: "Surge iOS",
  STASH: "Stash",
  SHADOWROCKET: "Shadowrocket",
  CLASH_VERGE: "Clash Verge",
};
const newId = () =>
  globalThis.crypto?.randomUUID?.() ||
  `rule-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const formatDate = (value: string) =>
  new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
const maskedUrl = (url: string) => {
  try {
    const parsed = new URL(url);
    const token = parsed.pathname.split("/").filter(Boolean).at(-1) || "";
    return `${parsed.origin}/sub/${token.slice(0, 6)}••••${token.slice(-4)}`;
  } catch {
    return "设备专属链接";
  }
};
const copyText = async (value: string) => {
  if (navigator.clipboard?.writeText) return navigator.clipboard.writeText(value);
  const area = document.createElement("textarea");
  area.value = value;
  area.style.position = "fixed";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.select();
  const copied = document.execCommand("copy");
  area.remove();
  if (!copied) throw new Error("copy failed");
};
const copyCredential = (url: string) => void copyText(url)
  .then(() => message.success("链接已复制"))
  .catch(() => Modal.warning({
    title: "请手动复制订阅链接",
    content: <><Alert type="warning" showIcon message="此链接等同访问凭证，请勿转发。" style={{ marginBottom: 12 }} /><Input readOnly value={url} onFocus={(event) => event.currentTarget.select()} /></>,
  }));
const overrideChanged = (item?: Override) =>
  Boolean(item && Object.keys(item).some((key) => key !== "id"));
const actionLabel = (rule: Rule | Override) => {
  const action = rule.action;
  if (!action) return "继承";
  if (action.type === "DIRECT" || action.type === "REJECT") return action.type;
  return action.policy || action.members?.join(" / ") || action.type;
};
const matchLabel = (value: string) => ({
  DOMAIN: "精确域名",
  "DOMAIN-SUFFIX": "根域及子域",
  "DOMAIN-KEYWORD": "域名关键词",
  "IP-CIDR": "IPv4",
  "IP-CIDR6": "IPv6",
  GEOIP: "GeoIP",
}[value] || value);

function RuleSummary({ rule, base }: { rule: Rule | Override; base?: Rule }) {
  const flows = rule.flows ?? base?.flows ?? [];
  const refs = rule.refs ?? base?.refs ?? [];
  const excluded = rule.excluded ?? [];
  return (
    <div className="routing-rule-summary">
      <Space size={[4, 4]} wrap>
        {flows.slice(0, 3).map((flow, index) => (
          <Tag key={`${flow.match}-${flow.domain}-${index}`}>{matchLabel(flow.match)} · {flow.domain}</Tag>
        ))}
        {refs.map((ref, index) => <Tag color="blue" key={`${ref.sourceId}-${index}`}>{ref.name || "外部规则"} · {ref.mode === "dynamic" ? "动态" : "静态"}{ref.count ? ` · ${ref.count}` : ""}</Tag>)}
        {excluded.length > 0 && <Tag color="orange">排除 {excluded.length} 条</Tag>}
        {!flows.length && !refs.length && <Text type="secondary">没有匹配项</Text>}
      </Space>
    </div>
  );
}

export function RoutingPage({ isAdmin, request, onChanged, legacy }: Props) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState("master");
  const [draftCommon, setDraftCommon] = useState<Rule[]>([]);
  const [draftPlan, setDraftPlan] = useState<Plan>();
  const [draftFallback, setDraftFallback] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editor, setEditor] = useState<{ value: Override; base?: Rule }>();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm] = Form.useForm();
  const [generateOpen, setGenerateOpen] = useState(false);
  const [generateForm] = Form.useForm();
  const [previewDevice, setPreviewDevice] = useState<string>();
  const [preview, setPreview] = useState<Preview>();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSearch, setPreviewSearch] = useState("");
  const [syncing, setSyncing] = useState(false);

  const selectedPlan = workspace?.plans.find((plan) => plan.id === selected);
  const canEdit = isAdmin || selected !== "master";
  const plans = useMemo(
    () => workspace?.plans || [],
    [workspace],
  );
  const activeRules = selected === "master" ? draftCommon : draftPlan?.rules || [];

  const load = async () => {
    setLoading(true);
    try {
      const next = await request<Workspace>("/routing");
      setWorkspace(next);
      setPreview(undefined);
      setDraftCommon(next.common);
      const nextSelected = selected !== "master" && !next.plans.some((plan) => plan.id === selected) ? "master" : selected;
      setSelected(nextSelected);
      setDraftPlan(next.plans.find((plan) => plan.id === nextSelected));
      setDraftFallback(nextSelected === "master" ? next.fallback : next.plans.find((plan) => plan.id === nextSelected)?.fallback ?? null);
      setDirty(false);
      if (!previewDevice) setPreviewDevice(next.devices[0]?.id);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);
  useEffect(() => {
    const guard = (event: BeforeUnloadEvent) => {
      if (!dirty) return;
      event.preventDefault();
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  const switchSelection = (id: string) => {
    if (id === selected) return;
    if (dirty && !window.confirm("当前规则有尚未保存的修改，确定放弃吗？")) return;
    setSelected(id);
    setPreview(undefined);
    setPreviewDevice(workspace?.devices.find(d=>d.planId===id)?.id ?? (id==="master"?workspace?.devices[0]?.id:undefined));
    setDraftPlan(workspace?.plans.find((plan) => plan.id === id));
    setDraftCommon(workspace?.common || []);
    setDraftFallback(id === "master" ? workspace?.fallback ?? null : workspace?.plans.find((plan) => plan.id === id)?.fallback ?? null);
    setDirty(false);
  };
  const updateRules = (rules: Rule[] | Override[]) => {
    if (selected === "master") setDraftCommon(rules as Rule[]);
    else setDraftPlan((current) => current ? { ...current, rules: rules as Override[] } : current);
    setDirty(true);
  };
  const save = async (assignAfterSave = false) => {
    if (!workspace) return;
    setSaving(true);
    try {
      const next = selected === "master"
        ? await request<Workspace>("/routing/common", {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ rules: draftCommon, fallback: draftFallback, revision: workspace.revision }),
          })
        : await request<Workspace>(`/routing/plans/${selected}`, {
            method: "PUT", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: draftPlan?.name, rules: draftPlan?.rules || [], fallback: draftFallback, revision: workspace.revision }),
          });
      setWorkspace(next);
      setPreview(undefined);
      setDraftCommon(next.common);
      setDraftPlan(next.plans.find((plan) => plan.id === selected));
      setDraftFallback(selected === "master" ? next.fallback : next.plans.find((plan) => plan.id === selected)?.fallback ?? null);
      setDirty(false);
      message.success("规则已保存，下次订阅更新时生效");
      onChanged();
      if (assignAfterSave && selected !== "master") openGenerate();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSaving(false);
    }
  };
  const openHistory = async () => {
    if (!workspace) return;
    setHistoryOpen(true);
    setHistoryLoading(true);
    try {
      const query = selected === "master" ? "" : `?planId=${encodeURIComponent(selected)}`;
      setHistory(await request<HistoryItem[]>(`/routing/history${query}`));
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setHistoryLoading(false);
    }
  };
  const restore = async (id: string) => {
    if (!workspace) return;
    if (dirty && !window.confirm("恢复历史版本会放弃当前未保存修改，确定继续吗？")) return;
    try {
      const next = await request<Workspace>("/routing/restore", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, ...(selected === "master" ? {} : { planId: selected }), revision: workspace.revision }),
      });
      setWorkspace(next);
      setPreview(undefined);
      setDraftCommon(next.common);
      setDraftPlan(next.plans.find((plan) => plan.id === selected));
      setDraftFallback(selected === "master" ? next.fallback : next.plans.find((plan) => plan.id === selected)?.fallback ?? null);
      setHistoryOpen(false);
      setDirty(false);
      message.success("已恢复历史版本");
      onChanged();
    } catch (error) {
      message.error((error as Error).message);
    }
  };
  const createPlan = async () => {
    if (!workspace) return;
    try {
      const values = await createForm.validateFields();
      const userId = values.userId || workspace.users[0]?.id;
      if (!userId) throw new Error("无法确定子规则方案所属用户");
      const next = await request<Workspace>("/routing/plans", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: values.name, userId, revision: workspace.revision }),
      });
      const created = next.plans.find((plan) => !workspace.plans.some((previous) => previous.id === plan.id));
      setWorkspace(next);
      setPreview(undefined);
      setCreateOpen(false);
      createForm.resetFields();
      if (created) {
        setPreviewDevice(undefined);
        setSelected(created.id);
        setDraftPlan(created);
        setDraftFallback(created.fallback ?? null);
        setDirty(false);
      }
      message.success("子规则方案已创建");
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    }
  };
  const saveEditor = (rule: Override) => {
    if (selected === "master") {
      const existing = draftCommon.find((item) => item.id === rule.id);
      const next: Rule = {
        id: rule.id,
        name: rule.name || existing?.name || "新规则",
        enabled: rule.enabled ?? existing?.enabled ?? true,
        flows: rule.flows ?? [],
        refs: rule.refs ?? [],
        excluded: rule.excluded ?? [],
        action: rule.action ?? existing?.action ?? { type: "DIRECT" },
      };
      updateRules(existing ? draftCommon.map((item) => item.id === next.id ? next : item) : [...draftCommon, next]);
    } else {
      const current = draftPlan?.rules || [];
      updateRules(current.some((item) => item.id === rule.id)
        ? current.map((item) => item.id === rule.id ? rule : item)
        : [...current, rule]);
    }
    setEditor(undefined);
  };
  const removeRule = (id: string) => updateRules(activeRules.filter((rule) => rule.id !== id));
  const revertRule = (id: string) => {
    if (selected === "master") return removeRule(id);
    updateRules((draftPlan?.rules || []).filter((rule) => rule.id !== id));
  };
  const moveRule = (index: number, direction: -1 | 1) => {
    const rules = [...activeRules];
    const target = index + direction;
    if (target < 0 || target >= rules.length) return;
    [rules[index], rules[target]] = [rules[target], rules[index]];
    updateRules(rules);
  };
  const moveRow = (rowId: string, direction: -1 | 1) => {
    if (selected === "master") return moveRule(planRows.findIndex((row) => row.id === rowId), direction);
    const index = activeRules.findIndex((rule) => rule.id === rowId);
    if (index >= 0) moveRule(index, direction);
  };
  const planRows = useMemo(() => {
    if (selected === "master") return draftCommon.map((rule) => ({ id: rule.id, rule, base: undefined, state: "总规则" }));
    const baseById = new Map((workspace?.common || []).map((base) => [base.id, base]));
    const local = (draftPlan?.rules || []).map((rule) => {
      const base = baseById.get(rule.id);
      baseById.delete(rule.id);
      return { id: rule.id, rule, base, state: !base ? "新增" : rule.enabled === false ? "排除" : "已覆盖" };
    });
    const inherited = [...baseById.values()].map((base) => ({ id: base.id, rule: { id: base.id }, base, state: "继承" }));
    return [...local, ...inherited];
  }, [selected, draftCommon, draftPlan, workspace]);
  const devicesForPlan = workspace?.devices.filter((device) => device.planId === selected) || [];
  const ownerName = draftPlan?.username;
  const ownerDevices = workspace?.devices.filter((device) => !ownerName || device.username === ownerName) || [];
  const editorDevices = selected === "master" ? workspace?.devices || [] : devicesForPlan.length ? devicesForPlan : ownerDevices;
  const availableClientValues = [...new Set([
    ...ownerDevices.filter(d=>d.enabled && d.client.startsWith("SURGE")).map((device) => device.client),
    ...(ownerDevices.some((device) => device.enabled && ["STASH", "SHADOWROCKET", "CLASH_VERGE"].includes(device.client)) ? ["OPENCLASH", "CLASH_VERGE", "STASH", "SHADOWROCKET"] : []),
  ])];
  const policyDevices = editorDevices;
  const fallbackPolicies = policyDevices.length
    ? policyDevices.map((device) => new Set(device.policies)).reduce((left, right) => new Set([...left].filter((value) => right.has(value))))
    : new Set<string>();
  const fallbackOptions = [...new Set(["DIRECT", "REJECT", ...[...fallbackPolicies].sort()])].map((value) => ({ value, label: value }));
  const openGenerate = () => {
    const empty = !devicesForPlan.length;
    generateForm.setFieldsValue({
      deviceIds: devicesForPlan.map((item) => item.id),
      clients: empty ? availableClientValues : [],
    });
    setGenerateOpen(true);
  };
  const openCreate = () => {
    if (dirty && !window.confirm("新建子规则会放弃当前未保存修改，确定继续吗？")) return;
    setCreateOpen(true);
  };

  const generate = async () => {
    if (!workspace || selected === "master") return;
    try {
      const values = await generateForm.validateFields();
      const selectedLinks: string[] = values.deviceIds || [];
      const moved = workspace.devices.filter((device) => selectedLinks.includes(device.id) && device.planId && device.planId !== selected);
      if (moved.length && !window.confirm(`${moved.map((item) => item.name).join("、")} 已属于其他子规则方案，确定重新分配吗？`)) return;
      const next = await request<Workspace>(`/routing/plans/${selected}/generate`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ revision: workspace.revision, deviceIds: selectedLinks, clients: values.clients || [] }),
      });
      setWorkspace(next);
      setPreview(undefined);
      setDraftPlan(next.plans.find((plan) => plan.id === selected));
      setPreviewDevice(next.devices.find(d=>d.planId===selected)?.id);
      setGenerateOpen(false);
      message.success("订阅链接已生成或重新分配");
      onChanged();
    } catch (error) {
      if (error instanceof Error) message.error(error.message);
    }
  };
  const loadPreview = async (deviceId = previewDevice) => {
    if (!deviceId) return;
    setPreviewLoading(true);
    try {
      setPreview(await request<Preview>(`/routing/preview/${deviceId}`));
      setPreviewDevice(deviceId);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setPreviewLoading(false);
    }
  };
  const syncAcl = async () => {
    if(dirty) return void message.warning("请先保存当前方案");
    setSyncing(true);
    try {
      const result=await request<{failed:number;updated:number}>("/rule-sets/sync/acl4ssr", { method: "POST" });
      if(result.failed) message.warning(`更新 ${result.updated} 项，失败 ${result.failed} 项`); else message.success("ACL4SSR 已同步");
      await load();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setSyncing(false);
    }
  };

  if (!loading && !workspace) return <Button onClick={()=>void load()}>加载失败，重试</Button>;
  if (loading || !workspace) return <Card className="routing-loading"><Spin tip="正在整理规则工作区…" /></Card>;

  const columns: TableColumnsType<(typeof planRows)[number]> = [
    {
      title: "规则", key: "rule", render: (_, row, index) => {
        const current = row.rule as Override;
        const name = current.name || row.base?.name || "未命名规则";
        const enabled = current.enabled ?? row.base?.enabled ?? true;
        return <div className="routing-rule-title"><Space wrap><Text strong>{index + 1}. {name}</Text><Tag color={row.state === "排除" ? "red" : row.state === "新增" ? "green" : row.state === "已覆盖" ? "blue" : undefined}>{row.state}</Tag>{!enabled && row.state !== "排除" && <Tag>已停用</Tag>}</Space><RuleSummary rule={row.rule} base={row.base} /></div>;
      },
    },
    { title: "动作", width: 180, render: (_, row) => <Tag color={actionLabel(row.rule) === "REJECT" ? "red" : actionLabel(row.rule) === "DIRECT" ? "green" : "blue"}>{actionLabel(row.rule) === "继承" ? actionLabel(row.base || row.rule) : actionLabel(row.rule)}</Tag> },
    {
      title: "操作", key: "action", width: 250, render: (_, row, index) => {
        const localIndex = selected === "master" ? index : activeRules.findIndex((item) => item.id === row.id);
        return <Space size={2} wrap>
        <Button type="link" size="small" onClick={() => setEditor({ value: row.rule, base: row.base })}>{row.state === "继承" ? "覆盖" : "编辑"}</Button>
        {row.state !== "继承" && <Button type="link" size="small" onClick={() => revertRule(row.id)}>{selected === "master" || row.state === "新增" ? "删除" : "恢复继承"}</Button>}
        <Button type="text" size="small" disabled={localIndex <= 0} onClick={() => moveRow(row.id, -1)}>上移</Button>
        <Button type="text" size="small" disabled={localIndex < 0 || localIndex === activeRules.length - 1} onClick={() => moveRow(row.id, 1)}>下移</Button>
      </Space>;
      },
    },
  ];

  const filteredPreview = (preview?.rows || []).filter((row) => `${row.domain} ${row.policy} ${row.origin}`.toLowerCase().includes(previewSearch.toLowerCase()));
  return (
    <div className="routing-page">
      <Card className="routing-hero">
        <div><Text className="routing-eyebrow">UNIFIED ROUTING</Text><Title level={3}>统一规则管理</Title><Text type="secondary">从总规则创建子方案，按需调整域名和节点，再生成各端订阅。</Text></div>
        <Alert type="info" showIcon message="规则优先级" description="子规则方案 > 管理员总规则 > 客户端原始规则。个人例外优先，其他内容自动继承。" />
      </Card>
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={6}>
          <Card className="routing-tree-card" title="规则结构" extra={<Button size="small" icon={<PlusOutlined />} onClick={openCreate}>新建子规则</Button>}>
            <button className={`routing-tree-item ${selected === "master" ? "is-active" : ""}`} onClick={() => switchSelection("master")}><span><b>管理员总规则</b><small>{workspace.common.length} 条 · 所有链接继承</small></span><Badge status="processing" /></button>
            <DividerLabel text="子规则方案" />
            {plans.map((plan) => {
              const count = workspace.devices.filter((device) => device.planId === plan.id).length;
              return <button key={plan.id} className={`routing-tree-item ${selected === plan.id ? "is-active" : ""}`} onClick={() => switchSelection(plan.id)}><span><b>{plan.name}</b><small>{isAdmin ? `${plan.username} · ` : ""}{count} 条链接 · {plan.rules.length} 个例外</small></span><Badge status={count ? "success" : "default"} /></button>;
            })}
            {!plans.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={isAdmin ? "尚未创建子规则方案" : "你还没有子规则方案"} />}
          </Card>
          <Card className="routing-source-card" title="外部规则库" extra={isAdmin && <Button type="link" size="small" loading={syncing} onClick={() => void syncAcl()}>同步 ACL4SSR</Button>}>
            <List size="small" pagination={{pageSize:5,simple:true}} dataSource={workspace.sources} locale={{ emptyText: "没有可引用来源" }} renderItem={(source) => <List.Item><List.Item.Meta title={<Space><Text>{source.name}</Text><Tag>{source.provider}</Tag></Space>} description={`${source.count} 条 · ${formatDate(source.updatedAt)}`} /></List.Item>} />
          </Card>
        </Col>
        <Col xs={24} xl={18}>
          <Card className="routing-workspace" title={<div>{selected === "master" ? <Text strong>管理员总规则</Text> : <Input variant="borderless" value={draftPlan?.name} maxLength={80} onChange={(event) => { setDraftPlan((current) => current ? { ...current, name: event.target.value } : current); setDirty(true); }} className="routing-plan-name" />}<br /><Text type="secondary">{selected === "master" ? "所有链接的公共基础规则" : `继承总规则，可为 ${draftPlan?.username || "当前用户"} 的订阅添加例外`}</Text></div>} extra={<Space wrap><Button icon={<HistoryOutlined />} onClick={() => void openHistory()}>版本</Button>{canEdit && <Button icon={<PlusOutlined />} onClick={() => setEditor({ value: { id: newId(), enabled: true } })}>添加规则</Button>}{canEdit && selected !== "master" && <Button icon={<LinkOutlined />} loading={saving} disabled={!dirty} onClick={() => void save(true)}>保存并生成订阅</Button>}{canEdit && <Button type="primary" icon={<SaveOutlined />} loading={saving} disabled={!dirty} onClick={() => void save()}>保存</Button>}</Space>}>
            {dirty && <Alert type="warning" showIcon message="有尚未保存的修改" style={{ marginBottom: 12 }} />}
            {!isAdmin && selected === "master" && <Alert type="info" showIcon message="总规则由管理员维护，你可以查看但不能修改。" style={{ marginBottom: 12 }} />}
            <Table rowKey="id" columns={columns.map((column) => !canEdit && column.key === "action" ? { ...column, render: () => null } : column)} dataSource={planRows} pagination={false} locale={{ emptyText: "当前没有规则，未命中流量将进入客户端原有规则" }} scroll={{ x: 820 }} />
            <div className="routing-fallback">
              <div><Text strong>本层兜底策略</Text><br /><Text type="secondary">留空时继续继承下一层，最终进入客户端原有规则和兜底。</Text></div>
              <Select
                allowClear
                disabled={!canEdit}
                placeholder="继承下一层"
                value={draftFallback ?? undefined}
                options={fallbackOptions}
                style={{ minWidth: 220 }}
                onChange={(value) => { setDraftFallback(value ?? null); setDirty(true); }}
              />
            </div>
            {selected !== "master" && <div className="routing-links"><div className="routing-section-head"><div><Text strong>关联订阅链接</Text><br /><Text type="secondary">一条链接只属于一个子规则方案，调整后链接地址保持不变。</Text></div><Button icon={<LinkOutlined />} disabled={dirty} onClick={openGenerate}>生成订阅</Button></div>{devicesForPlan.length ? <Row gutter={[10, 10]}>{devicesForPlan.map((device: CompatibleLink) => <Col xs={24} md={12} key={device.id}><Card size="small"><Space direction="vertical" size={2}><Space><Text strong>{device.name}</Text><Tag>{clientLabels[device.client] || device.client}</Tag></Space><Text code>{maskedUrl(device.url)}</Text>{device.compatibility && <Tooltip title={<div><div>成功输出 {device.compatibility.output} 个节点</div>{device.compatibility.skipped.map((item) => <div key={item.protocol}>未转换 {item.protocol.toUpperCase()}：{item.count}</div>)}{device.compatibility.warnings.map((warning, index) => <div key={index}>{warning}</div>)}</div>}><Tag color={device.compatibility.skipped.length ? "orange" : "success"}>输出 {device.compatibility.output}{device.compatibility.skipped.length ? ` · 未转换 ${device.compatibility.skipped.reduce((sum, item) => sum + item.count, 0)}` : " · 未跳过协议"}</Tag></Tooltip>}<Button size="small" type="link" icon={<CopyOutlined />} onClick={() => copyCredential(device.url)}>复制完整链接</Button></Space></Card></Col>)}</Row> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={ownerDevices.length ? "尚未关联订阅链接" : "该用户还没有可用模板，请先由管理员创建第一条订阅模板"} />}</div>}
          </Card>
          <Card className="routing-preview" title="最终生效预览" extra={<Space><Select style={{ width: 240 }} placeholder="选择订阅链接" value={previewDevice} onChange={(value) => void loadPreview(value)} options={workspace.devices.map((device) => ({ value: device.id, label: `${device.name} · ${clientLabels[device.client] || device.client}` }))} /><Button icon={<EyeOutlined />} loading={previewLoading} disabled={!previewDevice} onClick={() => void loadPreview()}>刷新预览</Button></Space>}>
            {preview ? <><Alert type="success" showIcon message={`最终兜底：${preview.fallback}`} description="来源列会说明规则来自子规则、总规则或客户端模板；灰色规则已被更高优先级覆盖。" style={{ marginBottom: 12 }} /><Input.Search allowClear placeholder="搜索域名、策略或来源" value={previewSearch} onChange={(event) => setPreviewSearch(event.target.value)} style={{ maxWidth: 360, marginBottom: 12 }} /><Table size="small" rowKey={(_, index) => String(index)} dataSource={filteredPreview} pagination={{ pageSize: 20, showSizeChanger: true }} columns={[{ title: "匹配", render: (_, row) => `${matchLabel(row.match)} · ${row.domain}` }, { title: "策略", dataIndex: "policy", render: (value) => <Tag>{value}</Tag> }, { title: "来源", dataIndex: "origin" }, { title: "状态", render: (_, row) => row.shadowed ? <Tag>已覆盖</Tag> : <Tag color="success">生效</Tag> }]} /></> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="选择一条订阅链接查看最终规则" />}
          </Card>
          {isAdmin && legacy && <Collapse className="routing-legacy" items={[{ key: "legacy", label: "传统订阅", children: legacy }]} />}
        </Col>
      </Row>
      <RuleEditor open={Boolean(editor)} value={editor?.value || { id: "new-rule" }} base={editor?.base} peers={activeRules.filter((item) => item.id !== editor?.value.id)} workspace={workspace} devices={editorDevices} request={request} isMaster={selected === "master"} onClose={() => setEditor(undefined)} onSave={saveEditor} />
      <Modal open={historyOpen} title="规则版本" footer={null} onCancel={() => setHistoryOpen(false)}><List loading={historyLoading} dataSource={history} locale={{ emptyText: "暂无历史版本" }} renderItem={(item) => <List.Item actions={canEdit ? [<Button key="restore" type="link" onClick={() => void restore(item.id)}>恢复</Button>] : undefined}><List.Item.Meta title={formatDate(item.createdAt)} description={`${item.count} 条规则`} /></List.Item>} /></Modal>
      <Modal open={createOpen} title="新建子规则方案" okText="创建" onOk={() => void createPlan()} onCancel={() => setCreateOpen(false)}><Form form={createForm} layout="vertical"><Form.Item name="name" label="方案名称" rules={[{ required: true, whitespace: true }]}><Input placeholder="例如 手机规则" maxLength={80} /></Form.Item>{isAdmin && <Form.Item name="userId" label="所属用户" rules={[{ required: true }]}><Select options={workspace.users.map((user) => ({ value: user.id, label: user.username }))} /></Form.Item>}</Form></Modal>
      <Modal open={generateOpen} title="生成或分配订阅" okText="确认分配" onOk={() => void generate()} onCancel={() => setGenerateOpen(false)} width={680}><Alert type="warning" showIcon message="重新分配会让链接改用当前子规则方案" description="链接地址不会变化；已经下载到客户端的旧配置无法被远程撤回。" style={{ marginBottom: 16 }} /><Form form={generateForm} layout="vertical"><Form.Item name="deviceIds" label="现有订阅链接"><Checkbox.Group className="routing-device-checks" options={ownerDevices.map((device) => ({ value: device.id, label: `${device.name} · ${clientLabels[device.client] || device.client}${device.planId && device.planId !== selected ? " · 将重新分配" : ""}` }))} /></Form.Item><Form.Item name="clients" label="新建客户端链接" extra="只显示当前用户已有模板能够转换的客户端；同一种客户端不会重复创建。OpenClash / Clash Verge 不复制私有两跳。"><Select mode="multiple" allowClear options={availableClientValues.map((value) => ({ value, label: clientLabels[value] || value }))} /></Form.Item></Form></Modal>
    </div>
  );
}

function DividerLabel({ text }: { text: string }) {
  return <div className="routing-divider">{text}</div>;
}
