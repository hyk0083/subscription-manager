import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { isIP } from "node:net";
import { parse, stringify } from "yaml";

export type NetworkSettings = {
  dns?: string;
  ipv6?: boolean;
  dnsIpv6?: boolean;
  excludeSimple?: boolean;
  bypass?: boolean;
  ips?: string[];
};

const privateIpv4 = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];
const keys = new Set(["dns", "ipv6", "dnsIpv6", "excludeSimple", "bypass", "ips"]);
const surge = new Set<DeviceClient>([DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS]);
const control = /[\r\n\0,]/;

function invalid(message = "客户端网络设置无效"): never {
  throw new BadRequestException(message);
}

function address(input: unknown, allowCidr: boolean): string {
  if (typeof input !== "string" || !input || control.test(input)) invalid("IP 地址无效");
  const [raw, prefix, extra] = input.split("/");
  const version = isIP(raw);
  if (!version || raw.includes("%") || extra !== undefined || (!allowCidr && prefix !== undefined)) invalid("IP 地址无效");
  if (prefix !== undefined) {
    if (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)) invalid("CIDR 网段无效");
    return `${raw}/${Number(prefix)}`;
  }
  return allowCidr ? raw + (version === 6 ? "/128" : "/32") : raw;
}

function boolean(value: unknown, name: string) {
  if (typeof value !== "boolean") invalid(`${name}必须是布尔值`);
  return value;
}

export function validateNetwork(client: DeviceClient, input: unknown): NetworkSettings {
  if (input === undefined || input === null) return {};
  if (typeof input !== "object" || Array.isArray(input)) invalid();
  const source = input as Record<string, unknown>;
  if (Object.keys(source).some(key => !keys.has(key))) invalid("包含不支持的网络设置");
  const output: NetworkSettings = {};

  if (source.dns !== undefined) {
    if (typeof source.dns !== "string") invalid("DNS 设置无效");
    output.dns = source.dns === "system" ? "system" : address(source.dns, false);
  }
  if (source.ipv6 !== undefined) output.ipv6 = boolean(source.ipv6, "IPv6");
  if (source.dnsIpv6 !== undefined) output.dnsIpv6 = boolean(source.dnsIpv6, "DNS IPv6");
  if (source.excludeSimple !== undefined) output.excludeSimple = boolean(source.excludeSimple, "简单主机名设置");
  if (source.bypass !== undefined) output.bypass = boolean(source.bypass, "绕过设置");
  if (source.ips !== undefined) {
    if (!Array.isArray(source.ips) || source.ips.length > 256) invalid("IP 列表无效");
    output.ips = [...new Set(source.ips.map(item => address(item, true)))];
  }

  const used = Object.keys(output);
  if (surge.has(client)) {
    if (output.dnsIpv6 !== undefined || output.ips !== undefined) invalid("Surge 不支持该网络设置");
  } else if (client === DeviceClient.STASH) {
    if (output.ipv6 === true || output.dnsIpv6 === true) invalid("Stash 的 IPv6 解析只能限制或保留原设置");
    if (output.excludeSimple !== undefined || output.bypass !== undefined || output.ips !== undefined)
      invalid("Stash 不支持该网络设置");
  } else if (client === DeviceClient.SHADOWROCKET) {
    if (used.some(key => key !== "ips")) invalid("Shadowrocket 仅支持 IP 直连设置");
  } else if (used.length) invalid("该客户端的网络设置由客户端本地管理");
  return output;
}

function yamlDocument(content: string) {
  let value: unknown;
  try { value = parse(content); } catch { invalid("客户端 YAML 配置无效"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid("客户端 YAML 配置无效");
  return value as Record<string, unknown>;
}

function surgeOutput(content: string, settings: NetworkSettings) {
  const eol = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = content.split(/\r?\n/);
  let start = lines.findIndex(line => /^\s*\[General\]\s*$/i.test(line));
  if (start < 0) {
    const managed = lines[0]?.startsWith("#!MANAGED-CONFIG") ? 1 : 0;
    lines.splice(managed, 0, "[General]");
    start = managed;
  }
  let end = lines.findIndex((line, index) => index > start && /^\s*\[[^\]]+\]\s*$/.test(line));
  if (end < 0) end = lines.length;
  const set = (key: string, value: string) => {
    const expression = new RegExp(`^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*=`, "i");
    const index = lines.findIndex((line, i) => i > start && i < end && expression.test(line));
    if (index >= 0) lines[index] = `${key} = ${value}`;
    else { lines.splice(end, 0, `${key} = ${value}`); end += 1; }
  };
  const merge = (key: string, additions: string[]) => {
    const expression = new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, "i");
    const index = lines.findIndex((line, i) => i > start && i < end && expression.test(line));
    const current = index >= 0 ? lines[index].match(expression)?.[1].split(",").map(item => item.trim()).filter(Boolean) || [] : [];
    set(key, [...new Set([...current, ...additions])].join(", "));
  };
  if (settings.dns !== undefined) set("dns-server", settings.dns);
  if (settings.ipv6 !== undefined) set("ipv6", String(settings.ipv6));
  if (settings.excludeSimple !== undefined) set("exclude-simple-hostnames", String(settings.excludeSimple));
  if (settings.bypass) {
    merge("skip-proxy", privateIpv4);
    merge("tun-excluded-routes", privateIpv4);
  }
  return lines.join(eol);
}

export function applyNetwork(client: DeviceClient, content: string, settings?: NetworkSettings): string {
  if (!settings || !Object.keys(settings).length) return content;
  const checked = validateNetwork(client, settings);
  if (surge.has(client)) return surgeOutput(content, checked);
  const document = yamlDocument(content);
  if (client === DeviceClient.STASH) {
    if (checked.dns !== undefined) {
      const dns = document.dns && typeof document.dns === "object" && !Array.isArray(document.dns)
        ? document.dns as Record<string, unknown> : {};
      dns.nameserver = [checked.dns];
      document.dns = dns;
    }
    if (checked.ipv6 !== undefined) document.ipv6 = checked.ipv6;
    if (checked.dnsIpv6 !== undefined) {
      const dns = document.dns && typeof document.dns === "object" && !Array.isArray(document.dns)
        ? document.dns as Record<string, unknown> : {};
      dns.ipv6 = checked.dnsIpv6;
      document.dns = dns;
    }
  } else if (client === DeviceClient.SHADOWROCKET && checked.ips?.length) {
    if (!Array.isArray(document.rules) || !document.rules.every(rule => typeof rule === "string"))
      invalid("Shadowrocket 配置缺少规则列表");
    const additions = checked.ips.map(value => `${isIP(value.split("/")[0]) === 6 ? "IP-CIDR6" : "IP-CIDR"},${value},DIRECT,no-resolve`);
    document.rules = [...additions.filter(rule => !(document.rules as string[]).includes(rule)), ...document.rules as string[]];
  }
  return stringify(document, { lineWidth: 0 });
}
