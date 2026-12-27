import { parse } from "yaml";

const ip = /^(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\/(?:[0-9]|[12]\d|3[0-2]))?$/;
const ipv6 = /^[0-9a-f:]+(?:\/\d{1,3})?$/i;
const validIpv6 = (value: string) => {
  if (!ipv6.test(value)) return false;
  const [address, prefix] = value.split("/");
  if (prefix !== undefined && (!/^\d{1,3}$/.test(prefix) || Number(prefix) > 128)) return false;
  try { return new URL(`http://[${address}]/`).hostname.length > 2; }
  catch { return false; }
};

export const normalizeIps = (value: string) => {
  const list = value.split(/[\s,，]+/).map((item) => item.trim()).filter(Boolean);
  return [...new Set(list.map((item) => {
    if (!ip.test(item) && !validIpv6(item)) throw new Error(`无法识别 IP 或网段：${item}`);
    if (item.includes("/")) return item.toLowerCase();
    return item.includes(":") ? `${item.toLowerCase()}/128` : `${item}/32`;
  }))];
};

export const normalizeDns = (value?: string) => {
  if (!value || value === "system") return value;
  const list = normalizeIps(value);
  if (list.length !== 1 || list[0].includes("/") && !/\/(?:32|128)$/.test(list[0]))
    throw new Error("DNS 服务器必须是单个 IP 地址");
  return list[0].replace(/\/(?:32|128)$/, "");
};

export const extractDirectIps = (text: string) => {
  const found: string[] = [];
  const add = (value: unknown) => { if (typeof value === "string") found.push(value.trim()); };
  if (/^\s*\[/m.test(text)) {
    let section = "";
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      const heading = line.match(/^\[([^\]]+)\]$/);
      if (heading) { section = heading[1].toLowerCase(); continue; }
      if (section === "rule") {
        const match = line.match(/^IP-CIDR6?,([^,]+),DIRECT(?:,|$)/i);
        if (match) add(match[1]);
      }
    }
  } else {
    const doc = parse(text, { maxAliasCount: 20 }) as { rules?: unknown[] };
    for (const rule of doc?.rules || []) {
      const match = typeof rule === "string" && rule.match(/^IP-CIDR6?,([^,]+),DIRECT(?:,|$)/i);
      if (match) add(match[1]);
    }
  }
  return normalizeIps(found.join("\n"));
};
