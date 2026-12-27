import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { isIP } from "node:net";

export type MatchFlow = { match: string; domain: string; noResolve?: boolean };

export const matchTypes = new Set([
  "DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD", "DOMAIN-WILDCARD",
  "IP", "IP-CIDR", "IP-CIDR6", "GEOIP", "GEOSITE", "IP-ASN",
  "SRC-IP-CIDR", "DST-PORT", "SRC-PORT", "NETWORK", "DOMAIN-REGEX",
  "RULE-SET", "LOGIC", "PROCESS-NAME",
]);

const noResolveTypes = new Set(["IP", "IP-CIDR", "IP-CIDR6", "GEOIP", "IP-ASN"]);
const domainLabel = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?)$/i;
const unsafe = /[\r\n\0]/;
const fail = (message: string): never => { throw new BadRequestException(message); };

const domain = (input: string) => {
  const value = input.toLowerCase().replace(/^\+?\./, "").replace(/\.$/, "");
  if (!value || value.length > 253 || value.includes("..") ||
      !value.split(".").every(label => domainLabel.test(label))) fail("域名规则值无效");
  return value;
};

const cidr = (input: string, family: 4 | 6) => {
  const [address, prefix, extra] = input.split("/");
  if (extra !== undefined || isIP(address) !== family || (prefix !== undefined && !/^\d{1,3}$/.test(prefix)))
    fail("CIDR 规则值无效");
  const maximum = family === 4 ? 32 : 128, bits = prefix === undefined ? maximum : Number(prefix);
  if (bits < 0 || bits > maximum) fail("CIDR 前缀无效");
  return `${address.toLowerCase()}/${bits}`;
};

const singleIp = (input: string) => {
  const family = isIP(input);
  if (!family) fail("IP 地址无效");
  return { match: family === 4 ? "IP-CIDR" : "IP-CIDR6", domain: `${input.toLowerCase()}/${family === 4 ? 32 : 128}` };
};

// Parse the complete expression before emitting any nested client rule.
function logic(input:string, depth=0):string {
  if(depth>6 || input.length>512)fail("逻辑组合过深或过长");
  const op=input.slice(0,input.indexOf(",")).trim().toUpperCase();
  const rest=input.slice(input.indexOf(",")+1).trim();
  if(!["AND","OR","NOT"].includes(op)||!rest.startsWith("(")||!rest.endsWith(")"))fail("逻辑组合格式无效");
  const inner=rest.slice(1,-1).trim(),parts:string[]=[];
  let i=0;
  while(i<inner.length){
    if(inner[i]!=="(")fail("逻辑条件须用括号包围");
    const start=++i;
    let nesting=1;
    for(;i<inner.length&&nesting;i++){
      if(inner[i]==="(")nesting++;
      if(inner[i]===")")nesting--;
    }
    if(nesting)fail("逻辑组合括号无效");
    const item=inner.slice(start,i-1),comma=item.indexOf(",");
    if(comma<1)fail("逻辑条件缺少类型或内容");
    const match=item.slice(0,comma).trim().toUpperCase();
    if(["AND","OR","NOT"].includes(match))parts.push(logic(item,depth+1));
    else {
      if(["LOGIC","PROCESS-NAME","RULE-SET","DOMAIN-REGEX"].includes(match))fail("该条件不能用于逻辑组合");
      const v=validateMatchFlow({match,domain:item.slice(comma+1)});
      parts.push(v.match+","+v.domain);
    }
    if(i<inner.length){
      if(inner[i++]!==","||i===inner.length)fail("逻辑组合分隔符无效");
      while(inner[i]===" ")i++;
    }
  }
  if(op==="NOT"?parts.length!==1:parts.length<2)fail("NOT 需要一个条件，AND 或 OR 至少需要两个条件");
  return op+",(("+parts.join("),(")+"))";
}

export function validateMatchFlow(input: MatchFlow): MatchFlow {
  if (!input || typeof input !== "object") fail("规则格式无效");
  let match = String(input.match || "").trim().toUpperCase();
  let value = String(input.domain || "").trim();
  if (!matchTypes.has(match)) fail("规则匹配类型不支持");
  if (!value || value.length > 512 || unsafe.test(value)) fail("规则值包含不安全字符");
  if (match !== "LOGIC" && value.includes(",")) fail("规则值包含不支持的分隔符");

  if (match === "IP") ({ match, domain: value } = singleIp(value));
  else if (["DOMAIN", "DOMAIN-SUFFIX"].includes(match)) value = domain(value);
  else if (match === "DOMAIN-KEYWORD") {
    value = value.toLowerCase(); if (/[\s,/:]/.test(value)) fail("域名关键词无效");
  } else if (match === "DOMAIN-WILDCARD") {
    value = value.toLowerCase(); if (!/[?*]/.test(value) || !/^[a-z0-9.*?-]+$/.test(value)) fail("域名通配符无效");
  } else if (match === "IP-CIDR") value = cidr(value, 4);
  else if (match === "IP-CIDR6") value = cidr(value, 6);
  else if (match === "SRC-IP-CIDR") value = cidr(value, isIP(value.split("/")[0]) === 6 ? 6 : 4);
  else if (match === "GEOIP") {
    value = value.toUpperCase(); if (!/^(?:[A-Z]{2}|LAN|PRIVATE)$/.test(value)) fail("GEOIP 规则值无效");
  } else if (match === "GEOSITE") {
    value = value.toLowerCase(); if (!/^[a-z0-9][a-z0-9_@.!+.-]{0,127}$/.test(value)) fail("GEOSITE 规则值无效");
  } else if (match === "IP-ASN") {
    if (!/^\d{1,10}$/.test(value) || Number(value) < 1 || Number(value) > 4294967295) fail("ASN 规则值无效");
    value = String(Number(value));
  } else if (["DST-PORT", "SRC-PORT"].includes(match)) {
    if (!/^\d{1,5}$/.test(value) || Number(value) < 1 || Number(value) > 65535) fail("端口规则值无效");
    value = String(Number(value));
  } else if (match === "NETWORK") {
    value = value.toUpperCase(); if (!/^(?:TCP|UDP)$/.test(value)) fail("网络协议仅支持 TCP 或 UDP");
  } else if (match === "DOMAIN-REGEX") {
    if (value.length > 256) fail("域名正则过长");
    try { new RegExp(value); } catch { fail("域名正则无效"); }
  } else if (match === "RULE-SET") {
    if (!/^[a-z0-9][a-z0-9_.:@+! -]{0,127}$/i.test(value)) fail("规则集名称无效");
  } else if (match === "LOGIC") value = logic(value);
  else if (match === "PROCESS-NAME") {
    if (/[\\/]/.test(value)) fail("进程名称规则值无效");
  }

  const noResolve = input.noResolve === true;
  if (input.noResolve !== undefined && typeof input.noResolve !== "boolean") fail("no-resolve 标记无效");
  if (noResolve && !noResolveTypes.has(String(input.match).toUpperCase())) fail("该规则类型不支持 no-resolve");
  return { match, domain: value, ...(noResolve ? { noResolve: true } : {}) };
}

const mihomo = new Set<DeviceClient>([DeviceClient.OPENCLASH, DeviceClient.CLASH_VERGE]);

export function renderMatch(client: DeviceClient, match: string): string {
  if (match === "RULE-SET") fail("规则集请使用外部规则库引用，不能手动填写名称");
  if (client === DeviceClient.SHADOWROCKET) {
    if (!["DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD", "IP-CIDR", "IP-CIDR6", "GEOIP"].includes(match))
      fail(`Shadowrocket 尚未验证 ${match} 规则，请改用兼容类型`);
    return match;
  }
  if (client === DeviceClient.SURGE_MAC || client === DeviceClient.SURGE_IOS) {
    if (["GEOSITE", "DOMAIN-REGEX"].includes(match)) fail(`Surge 不支持 ${match} 规则`);
    if (match === "SRC-IP-CIDR") return "SRC-IP";
    if (match === "DST-PORT") return "DEST-PORT";
    if (match === "NETWORK") return "PROTOCOL";
    return match;
  }
  if (client === DeviceClient.STASH && match === "SRC-IP-CIDR") return "SRC-IP";
  if (mihomo.has(client) || client === DeviceClient.STASH) return match;
  return fail("未知客户端规则格式");
}

export function mapRuleLine(client: DeviceClient, line: string): string {
  const index = line.indexOf(",");
  if (index < 1) fail("编译规则格式无效");
  const match = line.slice(0, index).toUpperCase();
  if (match !== "LOGIC") {
    const mapped = `${renderMatch(client, match)}${line.slice(index)}`;
    return match === "PROCESS-NAME" && (client === DeviceClient.SURGE_MAC || client === DeviceClient.SURGE_IOS)
      ? `${mapped} #!MACOS-ONLY` : mapped;
  }
  renderMatch(client, match);
  const mapped = line.slice(index).replace(/\(([A-Z-]+),/gi,
    (_, nested: string) => `(${renderMatch(client, nested.toUpperCase())},`);
  // LOGIC is the platform-neutral storage type. Target syntaxes start at AND/OR/NOT.
  return mapped.slice(1);
}
