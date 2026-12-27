import { parse, stringify } from "yaml";

export type ImportedDomain = { type: "DOMAIN" | "DOMAIN-SUFFIX"; domain: string; source: string };
export type ImportedApp = { type: "PROCESS-NAME" | "PROCESS-PATH"; name: string; source: string; target?: string; selected: boolean };
export type ImportedSetting = { key: string; label: string; value: string; selected: boolean; localOnly: boolean };
export type ParsedMigration = { domains: ImportedDomain[]; apps: ImportedApp[]; settings: ImportedSetting[]; skipped: number; duplicates: number; conflicts: number };

const unsafePolicy = /[\x00-\x1f\x7f,;=@]/;
const domainPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const safePolicy = (value: unknown) => {
  const policy = String(value ?? "").trim();
  return policy && policy.length <= 128 && !unsafePolicy.test(policy) && !policy.includes("://") ? policy : undefined;
};
const safeDomain = (type: string, value: unknown) => {
  let domain = String(value ?? "").trim().toLowerCase().replace(/\.$/, "");
  if (type === "DOMAIN-SUFFIX") domain = domain.replace(/^(?:\*|\+)\./, "");
  return domainPattern.test(domain) ? domain : undefined;
};
const normalizeIp = (value: string) => {
  const text = value.trim();
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?:\/(?:[0-9]|[12][0-9]|3[0-2]))?$/.test(text)) {
    const [ip] = text.split("/");
    if (ip.split(".").every((part) => Number(part) <= 255)) return text;
  }
  if (text.includes(":") && /^[a-f0-9:.]+(?:\/\d{1,3})?$/i.test(text) && Number(text.split("/")[1]||0)<=128) {
    try { new URL(`http://[${text.split("/")[0]}]/`); return text; } catch { return undefined; }
  }
  return undefined;
};

function rulesFrom(text: string): { rules: unknown[]; document?: Record<string, unknown>; surge: boolean } {
  if (/^\s*\[[^\]]+\]\s*$/m.test(text)) {
    let section = ""; const rules: string[] = [];
    for (const source of text.split(/\r?\n/)) {
      const line = source.trim();
      const heading = line.match(/^\[([^\]]+)\]$/);
      if (heading) { section = heading[1].toLowerCase(); continue; }
      if (section === "rule" && line && !/^[#;]/.test(line)) rules.push(line);
    }
    return { rules, surge: true };
  }
  if (/^\s*rules\s*:/m.test(text)) {
    const value = parse(text, { maxAliasCount: 20 });
    if (!value || typeof value !== "object" || !Array.isArray(value.rules)) throw new Error("配置缺少 rules 列表");
    return { rules: value.rules, document: value, surge: false };
  }
  return { rules: text.split(/\r?\n/).filter((line) => line.trim() && !/^[#;]/.test(line.trim())), surge: false };
}

export function parseMigration(text: string, client: string | null): ParsedMigration {
  if (!text.trim()) throw new Error("配置文件为空");
  const { rules, document, surge } = rulesFrom(text);
  const domains: ImportedDomain[] = [], apps: ImportedApp[] = [], settings: ImportedSetting[] = [];
  const shadowIps: string[] = [];
  const exact = new Set<string>(), match = new Map<string, string>();
  let skipped = 0, duplicates = 0, conflicts = 0;
  for (const raw of rules) {
    if (typeof raw !== "string" || raw.length > 1024 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw)) { skipped++; continue; }
    const line = raw.trim().replace(/\s+(?:\/\/|#)!?(?:REQUIREMENT\b.*|(?:MACOS|IOS|TVOS)-ONLY)\s*$/i, "");
    const [type, value, rawPolicy, ...flags] = line.split(",").map((part) => part.trim());
    const policy = safePolicy(rawPolicy);
    if (["DOMAIN", "DOMAIN-SUFFIX"].includes(type)) {
      const domain = safeDomain(type, value);
      if (!domain || !policy || flags.length || /^\d+\.\d+\.\d+\.\d+$/.test(domain)) { skipped++; continue; }
      const key = `${type}\0${domain}`, full = `${key}\0${policy}`;
      if (exact.has(full)) { duplicates++; continue; }
      exact.add(full);
      if (match.has(key)) { conflicts++; continue; }
      match.set(key, policy); domains.push({ type: type as ImportedDomain["type"], domain, source: policy });
    } else if (["IP-CIDR", "IP-CIDR6"].includes(type) && client === "SHADOWROCKET" && policy === "DIRECT") {
      const ip = normalizeIp(value);
      if (ip && !shadowIps.includes(ip)) shadowIps.push(ip); else skipped++;
    } else if (["PROCESS-NAME", "PROCESS-PATH"].includes(type) && policy && value && value.length <= 260 && !/[\x00-\x1f<>|]/.test(value)) {
      const invalidSurge = Boolean(client?.startsWith("SURGE") && (type === "PROCESS-PATH" || flags.length));
      if (client && !invalidSurge && !["OPENCLASH", "SHADOWROCKET"].includes(client)) apps.push({ type: type as ImportedApp["type"], name: value, source: policy, selected: false });
      else skipped++;
    } else skipped++;
  }
  if (shadowIps.length) settings.push({ key: "ips", label: "内网 IP 直连", value: shadowIps.join(", "), selected: false, localOnly: false });
  if (surge && client?.startsWith("SURGE")) {
    const general = text.match(/\[General\]([\s\S]*?)(?=\n\s*\[|$)/i)?.[1] || "";
    for (const row of general.split(/\r?\n/)) {
      const found = row.trim().match(/^(dns-server|ipv6|exclude-simple-hostnames|skip-proxy|tun-excluded-routes)\s*=\s*(.+)$/i);
      if (!found) continue;
      const key = found[1].toLowerCase(), value = found[2].trim();
      if (key === "dns-server" && (value === "system" || (normalizeIp(value) && !value.includes("/")))) settings.push({ key: "dns", label: "普通 DNS", value, selected: false, localOnly: false });
      else if (["ipv6", "exclude-simple-hostnames"].includes(key) && /^(true|false)$/i.test(value)) settings.push({ key: key === "ipv6" ? "ipv6" : "excludeSimple", label: key === "ipv6" ? "IPv6 域名解析" : "简单主机名", value: value.toLowerCase(), selected: false, localOnly: false });
      else if (["skip-proxy", "tun-excluded-routes"].includes(key)) {
        const values = value.split(",").map((part) => part.trim()).filter(Boolean);
        const valid = values.length > 0 && values.length <= 256 && values.every((item) => key === "skip-proxy" ? Boolean(normalizeIp(item) || safeDomain("DOMAIN-SUFFIX", item)) : Boolean(normalizeIp(item)));
        if (valid) settings.push({ key, label: key === "skip-proxy" ? "系统代理绕过" : "隧道路由排除", value: values.join(", "), selected: false, localOnly: true });
      }
    }
  }
  if (client === "STASH" && document) {
    const dns = document.dns as Record<string, unknown> | undefined;
    if (Array.isArray(dns?.nameserver) && dns.nameserver.length === 1 && typeof dns.nameserver[0] === "string" && (dns.nameserver[0] === "system" || (!dns.nameserver[0].includes("/") && Boolean(normalizeIp(dns.nameserver[0]))))) settings.push({ key: "dns", label: "默认解析器", value: dns.nameserver[0], selected: false, localOnly: false });
    if (document.ipv6 === false) settings.push({ key: "ipv6", label: "Stash 与应用 IPv6", value: "false", selected: false, localOnly: false });
    if (dns?.ipv6 === false) settings.push({ key: "dnsIpv6", label: "应用 IPv6 解析", value: "false", selected: false, localOnly: false });
  }
  return { domains, apps, settings, skipped, duplicates, conflicts };
}

export function migrationFile(client: string, apps: ImportedApp[], settings: ImportedSetting[]) {
  const rules = apps.filter((item) => item.selected && item.target).map((item) => `${item.type},${item.name},${item.target}${client.startsWith("SURGE") ? " #!MACOS-ONLY" : ""}`);
  const local = settings.filter((item) => item.selected && item.localOnly);
  if (client.startsWith("SURGE")) {
    const lines = ["#!name=Personal"];
    if (local.length) lines.push("", "[General]", ...local.map((item) => `${item.key} = ${item.value}`));
    if (rules.length) lines.push("", "[Rule]", ...rules);
    return rules.length || local.length ? { name: "Personal.sgmodule", body: `${lines.join("\n")}\n` } : undefined;
  }
  if (client === "STASH" && rules.length) return { name: "Personal.stoverride", body: stringify({ name: "Personal", rules }) };
  if (rules.length) return { name: `${client}-rules.txt`, body: `${rules.join("\n")}\n` };
  return undefined;
}
