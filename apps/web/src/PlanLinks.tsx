import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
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
  ImportOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  StopOutlined,
} from "@ant-design/icons";
import type { DownloadEvent, Link, LinkUsage, NetworkSettings, Override, Plan, Preview, RequestFn, Workspace } from "./routing-types";
import { MigrationAssistant } from "./MigrationAssistant";
import { NetworkEditor, normalizeDns, normalizeIps } from "./NetworkEditor";
import { savePlanImport } from "./save-plan-import";
import "./plan-links.css";

const { Text, Title } = Typography;
type Props = {
  workspace: Workspace;
  plan: Plan;
  request: RequestFn;
  isAdmin: boolean;
  onUpdate: (workspace: Workspace) => void;
};
type ClientSpec = { value: string; label: string; short: string; tone: string };
type UsageDetails = LinkUsage & { events: DownloadEvent[] };
const clients: ClientSpec[] = [
  { value: "OPENCLASH", label: "OpenClash", short: "OC", tone: "blue" },
  { value: "CLASH_VERGE", label: "Clash Verge", short: "CV", tone: "cyan" },
  { value: "SURGE_MAC", label: "Surge 新版", short: "SN", tone: "purple" },
  { value: "SURGE_IOS", label: "Surge 旧版", short: "SO", tone: "magenta" },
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
const statusMeta = (status: DownloadEvent["status"]) => ({
  SENT: { text: "已下发", color: "success" },
  NOT_MODIFIED: { text: "未变化 304", color: "default" },
  VERIFIED: { text: "已下载（路由器日志核对）", color: "processing" },
  FAILED: { text: "下载失败", color: "error" },
  INTERRUPTED: { text: "下载中断", color: "warning" },
}[status] || { text: status, color: "default" });
const time = (value: string) => new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "medium", hour12: false }).format(new Date(value));
const bytes = (value: number) => value < 1024 ? `${value} B` : value < 1024 * 1024 ? `${(value / 1024).toFixed(1)} KB` : `${(value / 1024 / 1024).toFixed(1)} MB`;

const warningKey = (actorId: string, planId: string) => `subscription-migration-warning:${actorId}:${planId}`;

export function PlanLinks({ workspace, plan, request, isAdmin, onUpdate }: Props) {
  const [busy, setBusy] = useState<string>();
  const [preview, setPreview] = useState<{ link: Link; data: Preview }>();
  const [previewLoading, setPreviewLoading] = useState(false);
  const [usage, setUsage] = useState<Record<string, LinkUsage>>({});
  const [usageDetails, setUsageDetails] = useState<{ link: Link; data: UsageDetails }>();
  const [usageLoading, setUsageLoading] = useState<string>();
  const [migrationClient, setMigrationClient] = useState<string>();
  const [settingsClient, setSettingsClient] = useState<string>();
  const [settingsDraft, setSettingsDraft] = useState<NetworkSettings>({});
  const [warned, setWarned] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(warningKey(workspace.actorId, plan.id)) || "[]")); }
    catch { return new Set(); }
  });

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
  const sourceClients = new Set(ownerLinks.filter((link) => link.reusable).map((link) => link.client));
  const hasYamlSource = ["CLASH_VERGE", "STASH", "SHADOWROCKET"].some((client) => sourceClients.has(client));
  const canCreate = (client: string) => client.startsWith("SURGE")
    ? sourceClients.has(client)
    : hasYamlSource;
  useEffect(() => {
    try {
      const last = localStorage.getItem(`${warningKey(workspace.actorId, plan.id)}:last`);
      if (last && clients.some((client) => client.value === last)) setMigrationClient(last);
    } catch { /* Private browsing can disable storage. */ }
  }, [plan.id, workspace.actorId]);

  const rememberMigration = (client: string) => {
    const next = new Set(warned).add(client);
    setWarned(next);
    try {
      localStorage.setItem(warningKey(workspace.actorId, plan.id), JSON.stringify([...next]));
      localStorage.setItem(`${warningKey(workspace.actorId, plan.id)}:last`, client);
    } catch { /* The UI continues without persistence. */ }
    setMigrationClient(client);
  };

  const loadUsage = async (link: Link, open = false) => {
    setUsageLoading(link.id);
    try {
      const data = await request<UsageDetails>(`/devices/${link.id}/usage`);
      setUsage((current) => ({ ...current, [link.id]: { total: data.total, success: data.success, latest: data.latest } }));
      if (open) setUsageDetails({ link, data });
    } catch (error) {
      if (open) message.error((error as Error).message);
    } finally {
      setUsageLoading(undefined);
    }
  };
  useEffect(() => {
    for (const link of planLinks) void loadUsage(link);
  }, [planLinks.map((link) => link.url).join(",")]);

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
    content: "旧链接会立即失效，下载记录也会清空，客户端需要重新粘贴新链接。已下载到客户端的节点凭证不会被远程撤回。",
    okText: "确认换链接",
    okButtonProps: { danger: true },
    onOk: async () => {
      const next = await mutate(`/devices/${link.id}/rotate`, { method: "POST" }, `rotate-${link.id}`);
      if (next) { message.success("新链接已生成"); void loadUsage(link); }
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
  const generate = async (client: string) => {
    if (linksByClient.has(client)) return;
    if (!canCreate(client)) return void message.error("当前用户没有可用于转换的兼容模板");
    const next = await mutate(`/routing/plans/${plan.id}/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision: workspace.revision, clients: [client] }),
    }, `generate-${client}`);
    if (!next) return;
    message.success("订阅链接已生成");
    setMigrationClient(undefined);
  };
  const saveImport = async (rules: Override[], settings?: NetworkSettings) => {
    const client = migrationClient || settingsClient;
    if (!client) return;
    const next = await savePlanImport(request, workspace, plan, rules, client, settings);
    onUpdate(next);
  };
  const openSettings = (client: string, link?: Link) => {
    setSettingsClient(client);
    setSettingsDraft(link?.network || plan.network?.[client] || {});
  };

  return (
    <section className="plan-links">
      <div className="plan-links-head">
        <div><Title level={4}>订阅链接</Title><Text type="secondary">按需生成独立链接。首次切换前，可用迁移助手分离本地 App 规则并导入已有域名规则。</Text></div>
      </div>
      <div className="plan-links-grid">
        {clients.map((client) => {
          const link = linksByClient.get(client.value);
          const eligible = canCreate(client.value);
          const compatibility = link?.compatibility;
          const skipped = compatibility?.skipped.reduce((sum, item) => sum + item.count, 0) || 0;
          const linkUsage = link ? usage[link.id] || link.usage : undefined;
          return <article className={`plan-link-card ${link?.enabled ? "is-enabled" : ""}`} key={client.value}>
            <div className="plan-link-top">
              <div className={`plan-link-logo tone-${client.tone}`}>{client.short}</div>
              <div className="plan-link-name"><Space size={6} wrap><Text strong>{client.label}</Text>{link ? <Badge status={link.enabled ? "success" : "default"} text={link.enabled ? "已启用" : "已停用"} /> : <Tag>{eligible ? "待生成" : "不可用"}</Tag>}</Space><Text type="secondary">{link?.name || (eligible ? "可从当前用户模板生成" : "缺少兼容的基础模板")}</Text></div>
            </div>
            {link ? <>
              <div className="plan-link-url"><code>{mask(link.url)}</code><Button type="text" size="small" icon={<CopyOutlined />} aria-label="复制链接" onClick={() => void copy(link.url)} /></div>
              {compatibility && <Tooltip title={<div><div>输出 {compatibility.output} 个节点</div>{compatibility.skipped.map((item) => <div key={item.protocol}>未转换 {item.protocol.toUpperCase()}：{item.count}</div>)}{compatibility.warnings.map((warning, index) => <div key={index}>{warning}</div>)}</div>}><Tag color={skipped ? "orange" : "green"}>输出 {compatibility.output}{skipped ? ` · 未转换 ${skipped}` : " · 全部兼容"}</Tag></Tooltip>}
              <UsageSummary usage={linkUsage} loading={usageLoading === link.id} onOpen={() => void loadUsage(link, true)} />
              <MigrationNotice visible={warned.has(client.value)} onOpen={() => rememberMigration(client.value)} />
              <div className="plan-link-actions">
                <Button size="small" icon={<ImportOutlined />} onClick={() => rememberMigration(client.value)}>首次迁移助手</Button>
                <Button size="small" icon={<InfoCircleOutlined />} onClick={() => openSettings(client.value, link)}>{client.value === "SHADOWROCKET" ? "内网 IP" : ["SURGE_MAC","SURGE_IOS","STASH"].includes(client.value) ? "客户端设置" : "同步说明"}</Button>
                <Button size="small" icon={<EyeOutlined />} loading={previewLoading} onClick={() => void loadPreview(link)}>兼容性 / 预览</Button>
                <Button size="small" icon={<ReloadOutlined />} loading={busy === `rotate-${link.id}`} onClick={() => rotate(link)}>换链接</Button>
                {isAdmin && <Button size="small" danger={link.enabled} icon={link.enabled ? <StopOutlined /> : undefined} loading={busy === `toggle-${link.id}`} onClick={() => toggle(link)}>{link.enabled ? "停用" : "启用"}</Button>}
              </div>
            </> : <>
              <div className="plan-link-missing"><Text type="secondary">{eligible ? "尚未生成链接。迁移助手可以先提取原配置中的个性化设置。" : "当前用户没有可用于转换的兼容模板"}</Text><Button type="primary" ghost icon={<PlusOutlined />} loading={busy === `generate-${client.value}`} disabled={!eligible} onClick={() => rememberMigration(client.value)}>生成订阅链接</Button></div>
              <div className="plan-link-actions">
                <Button size="small" icon={<ImportOutlined />} onClick={() => rememberMigration(client.value)}>首次迁移助手</Button>
                <Button size="small" icon={<InfoCircleOutlined />} onClick={() => openSettings(client.value)}>{client.value === "SHADOWROCKET" ? "内网 IP" : ["SURGE_MAC","SURGE_IOS","STASH"].includes(client.value) ? "客户端设置" : "同步说明"}</Button>
              </div>
              <MigrationNotice visible={warned.has(client.value)} onOpen={() => rememberMigration(client.value)} />
            </>}
          </article>;
        })}
        {extraLinks.map((link) => <article className={`plan-link-card is-extra ${link.enabled ? "is-enabled" : ""}`} key={link.id}>
          <div className="plan-link-top"><div className="plan-link-logo tone-cyan">+1</div><div className="plan-link-name"><Space wrap><Text strong>{link.name}</Text><Tag>{clients.find((client) => client.value === link.client)?.label || link.client}</Tag><Badge status={link.enabled ? "success" : "default"} text={link.enabled ? "已启用" : "已停用"} /></Space><Text type="secondary">同客户端的额外订阅链接</Text></div></div>
          <div className="plan-link-url"><code>{mask(link.url)}</code><Button type="text" size="small" icon={<CopyOutlined />} aria-label="复制链接" onClick={() => void copy(link.url)} /></div>
          <UsageSummary usage={usage[link.id] || link.usage} loading={usageLoading === link.id} onOpen={() => void loadUsage(link, true)} />
          <div className="plan-link-actions"><Button size="small" icon={<ImportOutlined />} onClick={() => rememberMigration(link.client)}>首次迁移助手</Button><Button size="small" icon={<EyeOutlined />} onClick={() => void loadPreview(link)}>兼容性 / 预览</Button><Button size="small" icon={<ReloadOutlined />} onClick={() => rotate(link)}>换链接</Button>{isAdmin && <Button size="small" danger={link.enabled} onClick={() => toggle(link)}>{link.enabled ? "停用" : "启用"}</Button>}</div>
        </article>)}
      </div>
      {migrationClient && <MigrationAssistant
        workspace={workspace}
        plan={plan}
        client={migrationClient}
        link={linksByClient.get(migrationClient)}
        close={() => setMigrationClient(undefined)}
        generate={() => generate(migrationClient)}
        save={saveImport}
      />}
      <Modal open={Boolean(settingsClient)} title={settingsClient ? `${clients.find((client) => client.value === settingsClient)?.label || settingsClient} · 客户端设置` : "客户端设置"} okText="保存设置" onCancel={() => setSettingsClient(undefined)} onOk={async () => {
        try {
          const normalized = {
            ...settingsDraft,
            ...(settingsClient === "SHADOWROCKET" ? { ips: normalizeIps((settingsDraft.ips || []).join("\n")) } : {}),
            dns: normalizeDns(settingsDraft.dns),
          };
          await saveImport(plan.rules, normalized);
          message.success("客户端设置已保存");
          setSettingsClient(undefined);
        } catch (error) { message.error((error as Error).message); }
      }}>
        {settingsClient && <NetworkEditor client={settingsClient} value={settingsDraft} onChange={setSettingsDraft} />}
      </Modal>
      <Modal open={Boolean(preview)} title={preview ? `${preview.link.name} · 最终预览` : "最终预览"} footer={null} onCancel={() => setPreview(undefined)} width={760}>
        {preview ? <><Descriptions size="small" column={2} bordered items={[{ key: "client", label: "客户端", children: clients.find((client) => client.value === preview.link.client)?.label || preview.link.client }, { key: "fallback", label: "最终兜底", children: preview.data.fallback }, { key: "nodes", label: "可见节点", children: `${preview.link.compatibility?.output ?? preview.link.nodes.length} 个` }, { key: "rules", label: "生效规则", children: `${preview.data.rows.filter((row) => !row.shadowed).length} 条` }]} /><div className="plan-link-preview"><ListPreview preview={preview.data} /></div></> : <Spin />}
      </Modal>
      <Modal open={Boolean(usageDetails)} title={usageDetails ? `${usageDetails.link.name} · 同步记录` : "同步记录"} footer={null} onCancel={() => setUsageDetails(undefined)} width={860}>
        {usageDetails && <>
          <Alert type="info" showIcon message="记录表示订阅配置已被下载" description="下载成功不能证明客户端已经采用新配置，也不代表节点正在产生实时流量。" style={{ marginBottom: 14 }} />
          <div className="plan-usage-head"><Text>共请求 {usageDetails.data.total} 次，成功 {usageDetails.data.success} 次，显示最近 {usageDetails.data.events.length} 条</Text><Button size="small" icon={<ReloadOutlined />} loading={usageLoading === usageDetails.link.id} onClick={() => void loadUsage(usageDetails.link, true)}>刷新</Button></div>
          <div className="plan-usage-events">{usageDetails.data.events.map((event) => <DownloadRow event={event} key={event.id} />)}{!usageDetails.data.events.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂时没有下载记录" />}</div>
        </>}
      </Modal>
    </section>
  );
}

function MigrationNotice({ visible, onOpen }: { visible: boolean; onOpen: () => void }) {
  if (!visible) return null;
  return <div className="plan-migration-notice">
    <InfoCircleOutlined />
    <span>更新订阅可能覆盖原配置里的 App 分流、DNS 和其他个人设置。</span>
    <Button type="link" size="small" onClick={onOpen}>重新打开迁移助手</Button>
  </div>;
}

function UsageSummary({ usage, loading, onOpen }: { usage?: LinkUsage; loading: boolean; onOpen: () => void }) {
  if (loading && !usage) return <Text type="secondary"><Spin size="small" /> 正在读取同步记录</Text>;
  if (!usage?.latest) return <Button className="plan-usage-button" type="link" size="small" loading={loading} onClick={onOpen}>尚无下载记录 · 查看同步记录</Button>;
  const meta = statusMeta(usage.latest.status);
  return <div className="plan-usage-summary"><Space size={5} wrap><Tag color={meta.color}>{meta.text}</Tag><Text type="secondary">最近 {time(usage.latest.createdAt)}</Text></Space><Button className="plan-usage-button" type="link" size="small" loading={loading} onClick={onOpen}>同步记录 · {usage.total} 次</Button></div>;
}

function DownloadRow({ event }: { event: DownloadEvent }) {
  const meta = statusMeta(event.status);
  const totals = [event.nodes !== null ? `${event.nodes} 节点` : "", event.groups !== null ? `${event.groups} 分组` : "", event.rules !== null ? `${event.rules} 规则` : ""].filter(Boolean).join(" · ");
  return <div className="plan-download-row"><div><Space wrap><Tag color={meta.color}>{meta.text}</Tag>{event.version && <Tag color={event.isCurrent === false ? "orange" : "blue"}>版本 {event.version}{event.isCurrent === false ? " · 非当前" : event.isCurrent ? " · 当前" : ""}</Tag>}</Space><div><Text type="secondary">{time(event.createdAt)} · HTTP {event.httpStatus || "—"} · {bytes(event.bytes)}</Text></div></div><div className="plan-download-detail"><Text>{totals || "未提供配置统计"}</Text><Text type="secondary">{event.agent || "未知客户端"}</Text></div></div>;
}

function ListPreview({ preview }: { preview: Preview }) {
  const rows = preview.rows.slice(0, 20);
  if (!rows.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有额外规则，将使用客户端原始规则" />;
  return <div>{rows.map((row, index) => <div className={`plan-preview-row ${row.shadowed ? "is-shadowed" : ""}`} key={`${row.match}-${row.domain}-${index}`}><code>{row.match},{row.domain}</code><Tag>{row.policy}</Tag><Text type="secondary">{row.origin}</Text></div>)}{preview.rows.length > rows.length && <Text type="secondary">仅显示前 20 条，共 {preview.rows.length} 条</Text>}</div>;
}
