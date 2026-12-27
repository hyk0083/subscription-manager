import { useMemo, useState } from "react";
import { Alert, Button, Checkbox, Collapse, Modal, Select, Space, Statistic, Tag, Typography, Upload, message } from "antd";
import { ArrowLeftOutlined, DownloadOutlined, FileTextOutlined, InboxOutlined, SafetyOutlined } from "@ant-design/icons";
import { DomainImport, mergedRules, prepareDomains, type DomainSession } from "./DomainImport";
import { migrationFile, parseMigration, type ImportedApp, type ImportedSetting, type ParsedMigration } from "./migration-parse";
import type { Link, NetworkSettings, Override, Plan, Workspace } from "./routing-types";
import "./migration-assistant.css";

const { Text, Title } = Typography;
type Stage = "intro" | "summary" | "domains" | "apps" | "network" | "preview" | "done" | "tutorial";
type Props = {
  workspace: Workspace; plan: Plan; client: string | null; link?: Link; close: () => void;
  generate: () => Promise<void>;
  save: (rules: Override[], settings?: NetworkSettings) => Promise<void>;
};
const labels: Record<string, string> = {
  OPENCLASH: "OpenClash", CLASH_VERGE: "Clash Verge", SURGE_MAC: "Surge 新版",
  SURGE_IOS: "Surge 旧版", STASH: "Stash", SHADOWROCKET: "Shadowrocket",
};
const instructions: Record<string, { title: string; steps: string[]; sample?: string; url: string }> = {
  OPENCLASH: { title: "OpenClash · 路由器本地规则", steps: ["导出原 YAML，并备份路由器的覆写设置。", "只保留自己添加的规则，放入 OpenClash 本地自定义规则。", "把新订阅另存为一份配置，切换后核对运行中的规则。"], sample: "DOMAIN,nas.home.arpa,DIRECT", url: "https://github.com/vernesong/OpenClash" },
  CLASH_VERGE: { title: "Clash Verge Rev · 订阅扩展规则", steps: ["从原配置中挑出个人规则，不复制 MATCH 兜底。", "导入新订阅后，在订阅的编辑规则中加入前置规则。", "保存并检查运行配置的规则顺序。"], sample: "DOMAIN,nas.home.arpa,DIRECT", url: "https://github.com/clash-verge-rev/clash-verge-rev.github.io/blob/main/docs/guide/extend.md" },
  SURGE_MAC: { title: "Surge · 本地模块", steps: ["从原配置 [Rule] 中找到自己添加的规则。", "下载并导入 Personal.sgmodule，在模块列表中启用。", "切换订阅后检查模块仍启用，并核对请求记录。"], sample: "#!name=Personal\n[Rule]\nPROCESS-NAME,Telegram,DIRECT #!MACOS-ONLY", url: "https://manual.nssurge.com/profile/module.html" },
  SURGE_IOS: { title: "Surge · 本地模块", steps: ["从原配置 [Rule] 中找到自己添加的规则。", "下载并导入 Personal.sgmodule，在模块列表中启用。", "切换订阅后检查模块仍启用，并核对请求记录。"], sample: "#!name=Personal\n[Rule]\nDOMAIN,nas.home.arpa,DIRECT", url: "https://manual.nssurge.com/profile/module.html" },
  STASH: { title: "Stash · 独立覆写", steps: ["从原 YAML 中挑出个人规则。", "下载并导入 Personal.stoverride，再启用该覆写。", "切换订阅后核对覆写和请求匹配结果。"], sample: "name: Personal\nrules:\n  - DOMAIN,nas.home.arpa,DIRECT", url: "https://stash.wiki/configuration/override" },
  SHADOWROCKET: { title: "Shadowrocket · 手动备份与核对", steps: ["保留原配置副本，记录自定义规则和策略名称。", "将内网 IP 导入当前链接，域名分流导入用户规则。", "另外导入新配置进行比对，确认后再停用旧配置。"], url: "https://apps.apple.com/us/app/shadowrocket/id932747118" },
};
const currentNetwork = (plan: Plan, client: string, link?: Link) => link?.network || plan.network?.[client] || {};
const pretty = (value: unknown) => value === undefined ? "未设置" : value === true ? "开启" : value === false ? "关闭" : Array.isArray(value) ? value.join("、") : String(value);
const download = (name: string, body: string) => {
  const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
  const anchor = document.createElement("a"); anchor.href = url; anchor.download = name; anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 5_000);
};

export function MigrationAssistant({ workspace, plan, client, link, close, generate, save }: Props) {
  const [feedback, feedbackHolder] = message.useMessage();
  const [stage, setStage] = useState<Stage>("intro");
  const [parsed, setParsed] = useState<ParsedMigration>();
  const [domainSession, setDomainSession] = useState<DomainSession>();
  const [apps, setApps] = useState<ImportedApp[]>([]);
  const [settings, setSettings] = useState<ImportedSetting[]>([]);
  const [busy, setBusy] = useState(false);
  const clientName = client ? labels[client] || client : "域名规则";
  const policyOptions = useMemo(() => {
    if (!client) return [];
    const exact = workspace.devices.filter((item) => item.username === plan.username && item.client === client);
    const compatible = exact.filter(item=>item.reusable);
    const candidates = link ? [link] : compatible.length ? compatible :
      workspace.devices.filter(item=>item.username===plan.username && item.reusable && !client.startsWith("SURGE") && ["STASH","SHADOWROCKET","CLASH_VERGE"].includes(item.client));
    return [...new Set(["DIRECT","REJECT", ...candidates.flatMap((item) => [...item.policies, ...item.nodes])])].map((value) => ({ value, label: value }));
  }, [client, link, plan.username, workspace.devices]);
  const file = client ? migrationFile(client, apps, settings) : undefined;
  const selectedSettings = settings.filter((item) => item.selected);

  const openParsed = (next: ParsedMigration) => {
    const session = prepareDomains(workspace, plan, next.domains);
    if(!next.domains.length&&!next.apps.length&&!next.settings.length) return feedback.warning("未识别到可迁移的规则或设置，请核对文件格式。");
    setParsed(next); setDomainSession(session); setApps(next.apps.map(app=>({...app,target:policyOptions.find(o=>o.value===app.source)?.value}))); setSettings(next.settings); setStage("summary");
  };
  const read = async (fileValue: File) => {
    if (fileValue.size > 4 * 1024 * 1024) return feedback.error("请选择 4 MB 以内的配置文件");
    try { openParsed(parseMigration(await fileValue.text(), client)); }
    catch { feedback.error("无法读取配置，请检查 YAML、CONF 或规则文本格式。"); }
  };
  const targetChanged = (index: number, target?: string) => setApps((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, target, selected: Boolean(target) } : item));
  const settingValue = (item: ImportedSetting) => item.localOnly || item.key === "dns" ? item.value
    : item.key === "ips" ? item.value.split(",").map((value) => value.trim()).filter(Boolean)
      : item.value === "true";
  const sameSetting = (item: ImportedSetting) => {
    if (!client) return false;
    const before = currentNetwork(plan, client, link)[item.key as keyof NetworkSettings];
    const after = settingValue(item);
    return Array.isArray(before) && Array.isArray(after)
      ? [...before].sort().join("\0") === [...after].sort().join("\0") : before === after;
  };
  const networkPatch = () => {
    if (!client) return undefined;
    const patch: NetworkSettings = { ...currentNetwork(plan, client, link) };
    for (const item of selectedSettings.filter((value) => !value.localOnly)) {
      if (item.key === "dns") patch.dns = item.value;
      if (item.key === "ipv6") patch.ipv6 = item.value === "true";
      if (item.key === "dnsIpv6") patch.dnsIpv6 = false;
      if (item.key === "excludeSimple") patch.excludeSimple = item.value === "true";
      if (item.key === "ips") patch.ips = item.value.split(",").map((value) => value.trim()).filter(Boolean);
    }
    return patch;
  };
  const confirm = async () => {
    if (!domainSession) return;
    if (apps.some((item) => item.selected && !item.target)) return feedback.error("请为已选 App 规则指定策略");
    const keys = selectedSettings.filter((item) => !item.localOnly).map((item) => item.key);
    if (new Set(keys).size !== keys.length) return feedback.error("同一网络设置存在多个候选值，请只选择一个");
    const domainSelected = domainSession.rows.some((row) => row.selected && row.status !== "重复");
    const settingSelected = selectedSettings.some((item) => !item.localOnly && !sameSetting(item));
    try {
      setBusy(true);
      if (domainSelected || settingSelected) await save(domainSelected ? mergedRules(domainSession) : plan.rules, settingSelected ? networkPatch() : undefined);
      setStage("done");
    } catch (error) { feedback.error((error as Error).message); } finally { setBusy(false); }
  };
  const generateLink = async () => {
    try { setBusy(true); await generate(); }
    catch (error) { feedback.error((error as Error).message); }
    finally { setBusy(false); }
  };
  const title = stage === "domains" ? "导入已有分流规则" : stage === "apps" ? "分离 App 规则" : stage === "network" ? "沿用网络设置" : stage === "preview" ? "预览变更" : `${clientName} · 首次迁移助手`;

  return <Modal open title={title} onCancel={close} footer={null} width={stage === "domains" ? 1180 : 720} className="migration-modal" destroyOnHidden>{feedbackHolder}
    {stage === "intro" && <div className="migration-stack">
      {!client ? <Alert showIcon type="info" message={`将域名导入「${plan.name}」`} description="仅比对完整域名和域名后缀。App 规则和网络设置请从相应客户端的迁移助手导入。" /> : <Alert type="warning" showIcon message="需要保留原有客户端设置吗？" description="更新订阅可能覆盖原配置里的 App 分流、DNS 和其他个人设置。首次切换前，请备份并分离需要保留的内容。" />}
      <Upload.Dragger accept=".yaml,.yml,.conf,.ini,.txt,.sgmodule,.stoverride" beforeUpload={(value) => { void read(value); return false; }} showUploadList={false} maxCount={1}>
        <p className="ant-upload-drag-icon"><InboxOutlined /></p><p className="ant-upload-text">上传当前配置</p><p className="ant-upload-hint">仅在浏览器本机读取，最大 4 MB。节点、凭据和脚本不会导入。</p>
      </Upload.Dragger>
      {client && <Button icon={<FileTextOutlined />} onClick={() => setStage("tutorial")}>查看手动分离教程</Button>}
      {!link && client && <Button type="primary" loading={busy} onClick={() => void generateLink()}>不迁移，直接生成链接</Button>}
      {link && <Text type="secondary">已有链接保持不变，可随时重新打开迁移助手。</Text>}
    </div>}
    {stage === "summary" && parsed && domainSession && <div className="migration-stack">
      <div className="migration-metrics"><Statistic title="新增域名" value={domainSession.rows.filter((row) => row.status === "新增").length} /><Statistic title="相同，自动跳过" value={domainSession.rows.filter((row) => row.status === "重复").length} /><Statistic title="策略冲突" value={domainSession.rows.filter((row) => row.status === "冲突").length} /></div>
      <Button className="migration-route" disabled={!domainSession.rows.length} onClick={() => setStage("domains")}><span><b>导入域名规则</b><small>筛选域名，分配到节点组或具体节点</small></span><Tag>{domainSession.rows.filter((row) => row.selected).length || `查看 ${domainSession.rows.length} 条`}</Tag></Button>
      {client && apps.length > 0 && <Button className="migration-route" onClick={() => setStage("apps")}><span><b>分离 App 规则</b><small>另存为设备本地 Module、Override 或清单</small></span><Tag>{apps.filter((item) => item.selected).length} 条</Tag></Button>}
      {client && settings.length > 0 && <Button className="migration-route" onClick={() => setStage("network")}><span><b>沿用网络设置</b><small>只展示与当前链接相关的可识别设置</small></span><Tag>{selectedSettings.length} 项</Tag></Button>}
      {Boolean(parsed.skipped||parsed.duplicates||parsed.conflicts)&&<Text type="secondary">文件内去重 {parsed.duplicates} 条，策略不同的同一匹配项保留首条（{parsed.conflicts} 条），其他跳过 {parsed.skipped} 条。</Text>}
      <Alert type="info" showIcon message="重复域名自动跳过，冲突域名必须重新指定。无法自动区分个人规则与原订阅规则，请核对后再选择。" />
      <div className="migration-actions"><Button onClick={close}>取消</Button><Button type="primary" disabled={!domainSession.rows.some((row) => row.selected) && !apps.some((item) => item.selected) && !selectedSettings.length} onClick={() => setStage("preview")}>预览变更</Button></div>
    </div>}
    {stage === "domains" && domainSession && <DomainImport session={domainSession} back={() => setStage("summary")} preview={() => setStage("preview")} />}
    {stage === "apps" && <div className="migration-stack"><Alert type="info" showIcon message="已匹配同名策略。缺失的策略请先选择替代项，再勾选需要分离的 App。策略改名后需要重新核对。" />
      {apps.map((item, index) => <div className="migration-row" key={`${item.type}-${item.name}-${index}`}><Checkbox checked={item.selected} disabled={!item.target} onChange={(event) => setApps((current) => current.map((value, itemIndex) => itemIndex === index ? { ...value, selected: event.target.checked } : value))}><b>{item.name}</b><small>{item.type} · 原策略 {item.source}</small></Checkbox><Select value={item.target} status={item.target ? undefined : "error"} placeholder="选择新策略" options={policyOptions} showSearch optionFilterProp="label" onChange={(value) => targetChanged(index, value)} /></div>)}
      <div className="migration-actions"><Button icon={<ArrowLeftOutlined />} onClick={() => setStage("summary")}>返回</Button><Button type="primary" onClick={() => setStage("summary")}>完成选择</Button></div></div>}
    {stage === "network" && client && <div className="migration-stack"><Alert type="info" showIcon message="这里比较的是平台保存的链接设置，无法读取设备 App 当前的本地开关。标为“独立文件”的项目会写入导出文件。" />
      {settings.map((item, index) => { const current = currentNetwork(plan, client, link)[item.key as keyof NetworkSettings]; const same = sameSetting(item); return <div className="migration-row" key={`${item.key}-${index}`}><Checkbox disabled={same} checked={item.selected} onChange={(event) => setSettings((rows) => rows.map((value, rowIndex) => rowIndex === index ? { ...value, selected: event.target.checked } : value))}><b>{item.label}</b><small>原配置 {pretty(settingValue(item))} · 当前 {pretty(current)}</small></Checkbox><Tag>{same ? "相同，跳过" : item.localOnly ? "独立文件" : "沿用"}</Tag></div>; })}
      <div className="migration-actions"><Button icon={<ArrowLeftOutlined />} onClick={() => setStage("summary")}>返回</Button><Button type="primary" onClick={() => setStage("summary")}>完成选择</Button></div></div>}
    {stage === "preview" && domainSession && <div className="migration-stack"><Alert type="info" showIcon message={`只更新「${plan.name}」及当前客户端设置。基础规则和其他用户不受影响。`} />
      <Title level={5}>域名分流 · {domainSession.rows.filter((row) => row.selected && row.status !== "重复").length} 条</Title>
      <Collapse items={[{ key: "domains", label: "查看已选域名与变更", children: <div className="migration-scroll">{domainSession.rows.filter((row) => row.selected && row.status !== "重复").map((row) => { const labelOf = (key: string) => domainSession.targets.find((target) => target.key === key)?.label || "未收录"; return <div key={`${row.type}-${row.domain}`}>{row.domain} · {row.type === "DOMAIN" ? "精确" : "后缀"} · {labelOf(row.current)} → {labelOf(row.target)}</div>; })}</div> }]} />
      {domainSession.rows.some((row) => row.selected && row.target.startsWith("node:")) && <Alert type="warning" showIcon message="指定节点不会自动故障转移。节点下线、改名或协议不兼容时需要重新分配。" />}
      {selectedSettings.length > 0 && <><Title level={5}>网络设置 · {selectedSettings.length} 项</Title>{selectedSettings.map((item) => <Text key={`${item.key}-${item.value}`}>{item.label} → {pretty(item.value)}</Text>)}</>}
      {file && <><Title level={5}>独立文件 · {file.name}</Title><pre className="migration-code">{file.body}</pre></>}
      <div className="migration-actions"><Button icon={<ArrowLeftOutlined />} onClick={() => setStage("summary")}>返回修改</Button><Button type="primary" loading={busy} onClick={() => void confirm()}>确认导入</Button></div></div>}
    {stage === "done" && <div className="migration-stack"><Alert type="success" showIcon message="迁移准备已完成" description={link ? "平台内容已按选择处理，已有订阅地址保持不变。" : "平台内容已按选择处理，现在可以按需生成当前客户端的链接。"} />
      {file && <Button type="primary" icon={<DownloadOutlined />} onClick={() => download(file.name, file.body)}>下载 {file.name}</Button>}
      {file && <Alert type="warning" showIcon message="请先在客户端导入并启用独立文件，再同步订阅链接。" />}
      {!link && client && <Button type={file ? "default" : "primary"} loading={busy} onClick={() => void generateLink()}>生成 {clientName} 链接</Button>}
      <Button onClick={close}>完成</Button></div>}
    {stage === "tutorial" && client && <Tutorial client={client} back={() => setStage("intro")} />}
  </Modal>;
}

function Tutorial({ client, back }: { client: string; back: () => void }) {
  const tutorial = instructions[client];
  if (!tutorial) return null;
  return <div className="migration-stack"><Alert type="warning" showIcon message="先备份正在使用的配置，验证通过前保留原件。" /><ol className="migration-steps">{tutorial.steps.map((step) => <li key={step}>{step}</li>)}</ol>{tutorial.sample && <pre className="migration-code">{tutorial.sample}</pre>}<Space wrap><Button icon={<ArrowLeftOutlined />} onClick={back}>返回迁移助手</Button><Button href={tutorial.url} target="_blank" rel="noreferrer" icon={<SafetyOutlined />}>官方说明</Button></Space></div>;
}
