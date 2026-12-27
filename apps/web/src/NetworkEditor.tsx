import { Alert, Button, Checkbox, Form, Input, Select, Space, Typography, Upload, message } from "antd";
import { ImportOutlined, ReloadOutlined } from "@ant-design/icons";
import { useState } from "react";
import type { NetworkSettings } from "./routing-types";
import { extractDirectIps, normalizeIps } from "./network-settings";
export { normalizeDns, normalizeIps } from "./network-settings";

const { Text } = Typography;
const privateRanges = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];

type Props = {
  client: string;
  value?: NetworkSettings;
  onChange: (value: NetworkSettings) => void;
};

export function NetworkEditor({ client, value = {}, onChange }: Props) {
  if (client === "OPENCLASH") return <Guidance title="请在 OpenClash 中管理网络设置" links={[["OpenClash 配置脚本","https://github.com/vernesong/OpenClash/blob/master/luci-app-openclash/root/usr/share/openclash/yml_change.sh#L503-L588"]]}>OpenClash 启动时会按路由器设置生成 DNS、IPv6 和 TUN 配置，订阅不能可靠覆盖这些选项。</Guidance>;
  if (client === "CLASH_VERGE") return <Guidance title="请在 Clash Verge Rev 中管理网络设置" links={[["扩展与应用优先级","https://github.com/clash-verge-rev/clash-verge-rev.github.io/blob/main/docs/guide/extend.md"]]}>应用会把本地保存的 DNS、IPv6 与 TUN 设置写回运行配置。</Guidance>;
  if (client === "SHADOWROCKET") {
    const current = value.ips?.length === 1 && value.ips[0].includes("\n") ? value.ips[0] : (value.ips || privateRanges).join("\n");
    return <div className="network-editor">
      <Guidance title="内网 IP 直连" links={[["开发者官方说明","https://apps.apple.com/us/app/shadowrocket/id932747118"]]}>额外追加 IP 直连规则，原模板条目保留。现有 YAML 输出需在设备端验证，不会修改 VPN 开关。</Guidance>
      <Input.TextArea rows={7} value={current} onChange={(event) => onChange({ ...value, ips: [event.target.value] })} placeholder="每行一个 IP 或 CIDR，例如 192.168.1.0/24" />
      <Space wrap>
        <Upload showUploadList={false} accept=".yaml,.yml,.conf,.ini,.txt" beforeUpload={async (file) => {
          try {
            const list = extractDirectIps(await file.text());
            onChange({ ...value, ips: [...new Set([...(value.ips || []), ...list])] });
            message.success(`已提取 ${list.length} 条 IP 直连规则`);
          } catch { message.error("没有识别到可用的 IP 直连规则"); }
          return false;
        }}><Button icon={<ImportOutlined />}>从现有配置提取</Button></Upload>
        <Button icon={<ReloadOutlined />} onClick={() => onChange({ ...value, ips: privateRanges })}>恢复常用私网</Button>
      </Space>
    </div>;
  }
  if (client.startsWith("SURGE")) return <div className="network-editor">
    <Guidance title="仅在当前配置同步 [General] 时生效" links={[["网络字段","https://manual.nssurge.com/profile/general.html"],["托管更新","https://manual.nssurge.com/profile/managed-profile.html"]]}>关联配置若只同步节点、策略组和规则，以下设置不会随订阅更新。</Guidance>
    <Checkbox checked={Boolean(value.bypass)} onChange={(event) => onChange({ ...value, bypass: event.target.checked })}>绕过常用内网 IP</Checkbox>
    <Text type="secondary">{privateRanges.join(" · ")}</Text>
    <DnsSetting value={value.dns} onChange={(dns) => onChange({ ...value, dns })} />
    <SettingSelect label="IPv6 域名解析" value={value.ipv6 === undefined ? "" : String(value.ipv6)} onChange={(next) => onChange({ ...value, ipv6: next === "" ? undefined : next === "true" })} options={[
      { value: "", label: "保留原配置" }, { value: "true", label: "查询 AAAA 记录" }, { value: "false", label: "不查询 AAAA 记录" },
    ]} />
    <SettingSelect label="简单主机名" value={value.excludeSimple === undefined ? "" : String(value.excludeSimple)} onChange={(next) => onChange({ ...value, excludeSimple: next === "" ? undefined : next === "true" })} options={[
      { value: "", label: "保留原配置" }, { value: "true", label: "交给虚拟网卡处理" }, { value: "false", label: "不额外排除" },
    ]} />
  </div>;
  return <div className="network-editor">
    <Guidance title="Stash 使用完整配置与本地覆写" links={[["DNS 解析","https://stash.wiki/features/dns-server"],["覆写优先级","https://stash.wiki/configuration/override"],["IPv6 路由","https://stash.wiki/faq/ipv6-compatible"]]}>本地覆写优先。Tunnel IPv6 路由仍需在设备的「设置 → 网络」中启用。</Guidance>
    <DnsSetting value={value.dns} onChange={(dns) => onChange({ ...value, dns })} />
    <SettingSelect label="IPv6 解析限制" value={value.ipv6 === false ? "all" : value.dnsIpv6 === false ? "apps" : ""} onChange={(next) => onChange({ ...value, ipv6: next === "all" ? false : undefined, dnsIpv6: next === "apps" ? false : undefined })} options={[
      { value: "", label: "保留原配置" }, { value: "apps", label: "仅对应用隐藏 AAAA" }, { value: "all", label: "Stash 与应用均仅解析 IPv4" },
    ]} />
  </div>;
}

function Guidance({ title, children, links = [] }: { title: string; children: React.ReactNode; links?: [string,string][] }) {
  return <Alert showIcon type="info" message={title} description={<div>{children}{links.length > 0 && <Space wrap style={{ marginTop: 6 }}>{links.map(([label,url]) => <Button key={url} type="link" size="small" href={url} target="_blank" rel="noreferrer" style={{ padding: 0 }}>{label} ↗</Button>)}</Space>}</div>} />;
}

function SettingSelect({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[] }) {
  return <Form.Item label={label} style={{ marginBottom: 0 }}><Select value={value} onChange={onChange} options={options} /></Form.Item>;
}

function DnsSetting({ value, onChange }: { value?: string; onChange: (value?: string) => void }) {
  const [mode, setMode] = useState(!value ? "" : value === "system" ? "system" : "custom");
  return <>
    <SettingSelect label="普通 DNS" value={mode} onChange={(next) => { setMode(next); onChange(next === "" ? undefined : next === "system" ? "system" : value === "system" ? undefined : value); }} options={[
      { value: "", label: "保留原配置" }, { value: "system", label: "使用系统 DNS" }, { value: "custom", label: "指定 DNS IP" },
    ]} />
    {mode === "custom" && <Form.Item label="DNS 服务器" style={{ marginBottom: 0 }}><Input value={value} onChange={(event) => onChange(event.target.value)} placeholder="例如 192.0.2.53 或 2001:db8::53" /></Form.Item>}
  </>;
}
