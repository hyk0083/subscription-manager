import { useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Checkbox,
  Descriptions,
  Empty,
  Input,
  Modal,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  message,
} from "antd";
import {
  CopyOutlined,
  EyeOutlined,
  PlusOutlined,
  ReloadOutlined,
  SettingOutlined,
  StopOutlined,
} from "@ant-design/icons";
import type { Link, Plan, Preview, RequestFn, Workspace } from "./routing-types";
import "./plan-links.css";

const { Text, Title } = Typography;
type Props = {
  workspace: Workspace;
  plan: Plan;
  request: RequestFn;
  isAdmin: boolean;
  onUpdate: (workspace: Workspace) => void;
  onSettings: (deviceId: string) => void;
};
type ClientSpec = { value: string; label: string; short: string; tone: string };
const clients: ClientSpec[] = [
  { value: "OPENCLASH", label: "Home OpenClash", short: "OC", tone: "blue" },
  { value: "CLASH_VERGE", label: "Clash Verge", short: "CV", tone: "cyan" },
  { value: "SURGE_MAC", label: "Surge Mac", short: "SM", tone: "purple" },
  { value: "SURGE_IOS", label: "Surge iOS", short: "SI", tone: "magenta" },
  { value: "STASH", label: "Stash", short: "ST", tone: "green" },
  { value: "SHADOWROCKET", label: "Shadowrocket", short: "SR", tone: "orange" },
];
const mask = (url: string) => {
  try {
    const value = new URL(url);
    const token = value.pathname.split("/").filter(Boolean).at(-1) || "";
    return `${value.origin}/sub/${token.slice(0, 6)}••••${token.slice(-4)}`;
  } catch {
    return "设备专属链接";
  }
};
const copy = async (url: string) => {
  try {
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(url);
    else {
      const area = document.createElement("textarea");
      area.value = url;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      if (!ok) throw new Error("copy failed");
    }
    message.success("订阅链接已复制");
  } catch {
    Modal.warning({
      title: "请手动复制订阅链接",
      content: <><Alert type="warning" showIcon message="此链接等同访问凭证，请勿转发。" style={{ marginBottom: 12 }} /><Input readOnly value={url} onFocus={(event) => event.currentTarget.select()} /></>,
    });
  }
};

export function PlanLinks({ workspace, plan, request, isAdmin, onUpdate, onSettings }: Props) {
  const [busy, setBusy] = useState<string>();
  const [generateOpen, setGenerateOpen] = useState(false);
  const [selectedClients, setSelectedClients] = useState<string[]>([]);
  const [selectedLinks, setSelectedLinks] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ link: Link; data: Preview }>();
  const [previewLoading, setPreviewLoading] = useState(false);

  const ownerLinks = workspace.devices.filter((link) => link.username === plan.username);
  const planLinks = ownerLinks.filter((link) => link.planId === plan.id);
  const { linksByClient, extraLinks } = useMemo(() => {
    const primary = new Map<string, Link>();
    const extras: Link[] = [];
    for (const link of planLinks) {
      if (primary.has(link.client)) extras.push(link);
      else primary.set(link.client, link);
    }
    return { linksByClient: primary, extraLinks: extras };
  }, [planLinks]);
  const sourceClients = new Set(ownerLinks.filter((link) => link.enabled).map((link) => link.client));
  const hasYamlSource = ["CLASH_VERGE", "STASH", "SHADOWROCKET"].some((client) => sourceClients.has(client));
  const canCreate = (client: string) => client.startsWith("SURGE")
    ? sourceClients.has(client)
    : hasYamlSource;
  const missingEligible = clients.filter((client) => !linksByClient.has(client.value) && canCreate(client.value));

  const mutate = async (path: string, options: RequestInit, key: string) => {
    setBusy(key);
    try {
      const result = await request<unknown>(path, options);
      const next = result && typeof result === "object" && Array.isArray((result as Workspace).devices)
        ? result as Workspace
        : await request<Workspace>("/routing");
      onUpdate(next);
      return next;
    } catch (error) {
      message.error((error as Error).message);
      return undefined;
    } finally {
      setBusy(undefined);
    }
  };
  const rotate = (link: Link) => Modal.confirm({
    title: `重新生成 ${link.name} 的链接？`,
    content: "旧链接会立即失效，客户端需要重新粘贴新链接。已下载到客户端的节点凭证不会被远程撤回。",
    okText: "确认换链接",
    okButtonProps: { danger: true },
    onOk: async () => {
      const next = await mutate(`/devices/${link.id}/rotate`, { method: "POST" }, `rotate-${link.id}`);
      if (next) message.success("新链接已生成");
    },
  });
  const toggle = (link: Link) => Modal.confirm({
    title: `${link.enabled ? "停用" : "启用"} ${link.name}？`,
    content: link.enabled ? "停用后，该订阅链接会立即停止下载。" : "启用后，持有链接的人可以下载配置。",
    okText: link.enabled ? "停用" : "启用",
    okButtonProps: { danger: link.enabled },
    onOk: async () => {
      const next = await mutate(`/devices/${link.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !link.enabled }),
      }, `toggle-${link.id}`);
      if (next) message.success(link.enabled ? "订阅已停用" : "订阅已启用");
    },
  });
  const loadPreview = async (link: Link) => {
    setPreviewLoading(true);
    try {
      setPreview({ link, data: await request<Preview>(`/routing/preview/${link.id}`) });
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setPreviewLoading(false);
    }
  };
  const openGenerate = (client?: string) => {
    setSelectedClients(client ? [client] : missingEligible.map((item) => item.value));
    setSelectedLinks(planLinks.map((link) => link.id));
    setGenerateOpen(true);
  };
  const generate = async () => {
    const moved = ownerLinks.filter((link) => selectedLinks.includes(link.id) && link.planId && link.planId !== plan.id);
    if (moved.length && !window.confirm(`${moved.map((link) => link.name).join("、")} 已属于其他规则方案，确定重新分配吗？`)) return;
    const next = await mutate(`/routing/plans/${plan.id}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: workspace.revision, deviceIds: selectedLinks, clients: selectedClients }),
    }, "generate");
    if (next) {
      setGenerateOpen(false);
      message.success("订阅链接已生成或重新分配");
    }
  };

  return (
    <section className="plan-links">
      <div className="plan-links-head">
        <div><Title level={4}>订阅链接</Title><Text type="secondary">每种客户端独立生成，规则方案相同，输出格式按客户端自动转换。</Text></div>
        <Space wrap>
          {isAdmin && <Button icon={<SettingOutlined />} onClick={() => onSettings("")}>添加模板</Button>}
          <Button type="primary" icon={<PlusOutlined />} disabled={!missingEligible.length && !ownerLinks.some((link) => link.planId !== plan.id)} onClick={() => openGenerate()}>批量生成 / 分配</Button>
        </Space>
      </div>
      <div className="plan-links-grid">
        {clients.map((client) => {
          const link = linksByClient.get(client.value);
          const eligible = canCreate(client.value);
          const compatibility = link?.compatibility;
          const skipped = compatibility?.skipped.reduce((sum, item) => sum + item.count, 0) || 0;
          return <article className={`plan-link-card ${link?.enabled ? "is-enabled" : ""}`} key={client.value}>
            <div className="plan-link-top">
              <div className={`plan-link-logo tone-${client.tone}`}>{client.short}</div>
              <div className="plan-link-name"><Space size={6} wrap><Text strong>{client.label}</Text>{link ? <Badge status={link.enabled ? "success" : "default"} text={link.enabled ? "已启用" : "已停用"} /> : <Tag>{eligible ? "待生成" : "不可用"}</Tag>}</Space><Text type="secondary">{link?.name || (eligible ? "可从当前用户模板生成" : "缺少兼容的基础模板")}</Text></div>
            </div>
            {link ? <>
              <div className="plan-link-url"><code>{mask(link.url)}</code><Button type="text" size="small" icon={<CopyOutlined />} aria-label="复制链接" onClick={() => void copy(link.url)} /></div>
              {compatibility && <Tooltip title={<div><div>输出 {compatibility.output} 个节点</div>{compatibility.skipped.map((item) => <div key={item.protocol}>未转换 {item.protocol.toUpperCase()}：{item.count}</div>)}{compatibility.warnings.map((warning, index) => <div key={index}>{warning}</div>)}</div>}><Tag color={skipped ? "orange" : "green"}>输出 {compatibility.output}{skipped ? ` · 未转换 ${skipped}` : " · 全部兼容"}</Tag></Tooltip>}
              <div className="plan-link-actions">
                {isAdmin ? <Button size="small" icon={<SettingOutlined />} onClick={() => onSettings(link.id)}>模板设置</Button> : <Button size="small" icon={<EyeOutlined />} loading={previewLoading} onClick={() => void loadPreview(link)}>兼容性 / 预览</Button>}
                <Button size="small" icon={<ReloadOutlined />} loading={busy === `rotate-${link.id}`} onClick={() => rotate(link)}>换链接</Button>
                {isAdmin && <Button size="small" danger={link.enabled} icon={link.enabled ? <StopOutlined /> : undefined} loading={busy === `toggle-${link.id}`} onClick={() => toggle(link)}>{link.enabled ? "停用" : "启用"}</Button>}
              </div>
            </> : <div className="plan-link-missing"><Text type="secondary">{eligible ? "尚未为此方案生成链接" : "当前用户没有可用于转换的模板"}</Text><Button type="primary" ghost disabled={!eligible} onClick={() => openGenerate(client.value)}>生成此客户端</Button></div>}
          </article>;
        })}
        {extraLinks.map((link) => <article className={`plan-link-card is-extra ${link.enabled ? "is-enabled" : ""}`} key={link.id}>
          <div className="plan-link-top"><div className="plan-link-logo tone-cyan">+1</div><div className="plan-link-name"><Space wrap><Text strong>{link.name}</Text><Tag>{clients.find((client) => client.value === link.client)?.label || link.client}</Tag><Badge status={link.enabled ? "success" : "default"} text={link.enabled ? "已启用" : "已停用"} /></Space><Text type="secondary">同客户端的额外订阅链接</Text></div></div>
          <div className="plan-link-url"><code>{mask(link.url)}</code><Button type="text" size="small" icon={<CopyOutlined />} aria-label="复制链接" onClick={() => void copy(link.url)} /></div>
          <div className="plan-link-actions">{isAdmin ? <Button size="small" icon={<SettingOutlined />} onClick={() => onSettings(link.id)}>模板设置</Button> : <Button size="small" icon={<EyeOutlined />} onClick={() => void loadPreview(link)}>兼容性 / 预览</Button>}<Button size="small" icon={<ReloadOutlined />} onClick={() => rotate(link)}>换链接</Button>{isAdmin && <Button size="small" danger={link.enabled} onClick={() => toggle(link)}>{link.enabled ? "停用" : "启用"}</Button>}</div>
        </article>)}
      </div>
      <Modal open={generateOpen} title="生成或分配订阅链接" okText="确认" confirmLoading={busy === "generate"} onOk={() => void generate()} onCancel={() => setGenerateOpen(false)} width={720}>
        <Alert type="warning" showIcon message="重新分配不会更换链接地址" description="被选中的现有链接会改用当前规则方案；已经下载的旧配置不会被远程撤回。" style={{ marginBottom: 16 }} />
        <div className="plan-link-form-block"><Text strong>生成缺少的客户端</Text><Checkbox.Group value={selectedClients} onChange={(values) => setSelectedClients(values as string[])} options={clients.filter((client) => canCreate(client.value) && !linksByClient.has(client.value)).map((client) => ({ value: client.value, label: client.label }))} /></div>
        <div className="plan-link-form-block"><Text strong>绑定现有链接</Text><Checkbox.Group value={selectedLinks} onChange={(values) => setSelectedLinks(values as string[])} options={ownerLinks.map((link) => ({ value: link.id, label: `${link.name} · ${clients.find((client) => client.value === link.client)?.label || link.client}${link.planId && link.planId !== plan.id ? " · 将从其他方案移入" : ""}` }))} /></div>
      </Modal>
      <Modal open={Boolean(preview)} title={preview ? `${preview.link.name} · 最终预览` : "最终预览"} footer={null} onCancel={() => setPreview(undefined)} width={760}>
        {preview ? <><Descriptions size="small" column={2} bordered items={[{ key: "client", label: "客户端", children: clients.find((client) => client.value === preview.link.client)?.label || preview.link.client }, { key: "fallback", label: "最终兜底", children: preview.data.fallback }, { key: "nodes", label: "可见节点", children: `${preview.link.compatibility?.output ?? preview.link.nodes.length} 个` }, { key: "rules", label: "生效规则", children: `${preview.data.rows.filter((row) => !row.shadowed).length} 条` }]} /><div className="plan-link-preview"><ListPreview preview={preview.data} /></div></> : <Spin />}
      </Modal>
    </section>
  );
}

function ListPreview({ preview }: { preview: Preview }) {
  const rows = preview.rows.slice(0, 20);
  if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有额外规则，将使用客户端原始规则" />;
  return <div>{rows.map((row, index) => <div className={`plan-preview-row ${row.shadowed ? "is-shadowed" : ""}`} key={`${row.match}-${row.domain}-${index}`}><code>{row.match},{row.domain}</code><Tag>{row.policy}</Tag><Text type="secondary">{row.origin}</Text></div>)}{preview.rows.length > rows.length && <Text type="secondary">仅显示前 20 条，共 {preview.rows.length} 条</Text>}</div>;
}
