import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse, stringify } from "yaml";

type Proxy = Record<string, unknown> & { name: string; type: string };
type Group = Record<string, unknown> & { name: string; proxies: string[] };
const surgeClients = new Set<DeviceClient>([DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS]);
const invalidText = (value: string) => /[\r\n\0]/.test(value);
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
function fail(message: string): never { throw new BadRequestException(message); }
const boolean = (value: unknown) =>
  typeof value === "string" ? !["", "0", "false", "no", "off"].includes(value.toLowerCase()) : Boolean(value);

export function canRenderVless(node: Record<string, unknown>) {
  const flow = text(node.flow);
  return ["", "raw", "tcp"].includes(text(node.network).toLowerCase()) &&
    !node["reality-opts"] && (!node.encryption || node.encryption === "none") &&
    (!flow || flow === "xtls-rprx-vision") && boolean(node.tls) &&
    /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(text(node.uuid));
}

const normalizeNodes = (input: Record<string, unknown>[], surge: boolean, enableVless:boolean): Proxy[] => {
  if (!Array.isArray(input)) fail("机场节点格式无效");
  const nodes = input.flatMap((source) => {
    if (!source || typeof source !== "object") fail("机场节点格式无效");
    const name = text(source.name), type = text(source.type).toLowerCase();
    const server = text(source.server), port = Number(source.port);
    if (!name || invalidText(name) || !type || !server || invalidText(server) ||
        !Number.isInteger(port) || port < 1 || port > 65535) fail("机场节点字段无效");
    if (surge && type !== "anytls" && !(type === "vless" && enableVless && canRenderVless(source))) return [];
    return [{ ...source, name, type, server, port } as Proxy];
  });
  if (!nodes.length) fail("该客户端没有可用的机场节点");
  if (new Set(nodes.map((node) => node.name)).size !== nodes.length) fail("机场节点名称重复");
  return nodes;
};

export const eligibleAirportNodeNames = (
  client: DeviceClient, input: Record<string, unknown>[], enableVless = client === DeviceClient.SURGE_MAC,
) => normalizeNodes(input, surgeClients.has(client), enableVless).map((node) => node.name);

const updateReferences = (
  members: string[], oldNames: string[], newNames: string[], replacements = new Map<string, string>(),
  groupName = "",
) => {
  const old = new Set(oldNames), current = members.filter((name) => old.has(name));
  if (!current.length) return members;
  if (current.length !== oldNames.length) {
    const kept = members.flatMap((name) => {
      if (!old.has(name) || newNames.includes(name)) return [name];
      return replacements.has(name) ? [replacements.get(name)!] : [];
    }).filter((name, index, values) => values.indexOf(name) === index);
    if (!kept.some(name => !name.includes("=")))
      fail(`更新会使策略组「${groupName || "未命名"}」失去所有节点`);
    return kept;
  }
  const first = members.findIndex((name) => old.has(name));
  return [...members.slice(0, first).filter((name) => !old.has(name)),
    ...newNames, ...members.slice(first).filter((name) => !old.has(name))];
};

const yamlState = (template: string, groupName: string) => {
  let value: unknown;
  try { value = parse(template); } catch { fail("客户端 YAML 模板无效"); }
  if (!value || typeof value !== "object") fail("客户端 YAML 模板无效");
  const doc = value as Record<string, unknown>;
  if (!Array.isArray(doc.proxies) || !Array.isArray(doc["proxy-groups"]))
    fail("客户端 YAML 模板缺少节点或策略组");
  const proxies = doc.proxies as Proxy[], groups = doc["proxy-groups"] as Group[];
  if (proxies.some((node) => !node || typeof node !== "object" || !text(node.name)) ||
      groups.some((item) => !item || typeof item !== "object" || !text(item.name) || !Array.isArray(item.proxies)))
    fail("客户端 YAML 模板的节点或策略组无效");
  const group = groups.find((item) => item?.name === groupName);
  if (!group || !Array.isArray(group.proxies) || !group.proxies.length)
    fail("机场专属策略组不存在或为空");
  const proxyNames = new Set(proxies.map((node) => text(node?.name)));
  const groupNames = new Set(groups.map((item) => text(item?.name)));
  if (group.proxies.some((name) => typeof name !== "string" || !proxyNames.has(name) || groupNames.has(name)))
    fail("机场专属策略组只能包含真实节点");
  return { doc, proxies, groups, group, oldNames: [...group.proxies] };
};

const csv = (line: string) => {
  const values: string[] = []; let value = "", quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) { values.push(value.trim()); value = ""; }
    else value += char;
  }
  if (quoted) fail("Surge 模板包含未闭合的引号");
  values.push(value.trim()); return values;
};
const quote = (value: string) => /[,"\r\n]|^\s|\s$/.test(value)
  ? '"' + value.replace(/"/g, '""') + '"' : value;
type SurgeLine = { index: number; name: string; value: string };
const surgeState = (template: string, groupName: string) => {
  const lines = template.split(/\r?\n/), proxy: SurgeLine[] = [], groups: SurgeLine[] = [];
  let section = "";
  lines.forEach((line, index) => {
    const heading = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1];
    if (heading) { section = heading.toLowerCase(); return; }
    const separator = line.indexOf("=");
    if (separator < 1 || !["proxy", "proxy group"].includes(section)) return;
    const names = csv(line.slice(0, separator).trim());
    if (names.length !== 1) fail("Surge 模板名称无效");
    const item = { index, name: names[0], value: line.slice(separator + 1).trim() };
    if (!item.name || invalidText(item.name)) fail("Surge 模板名称无效");
    (section === "proxy" ? proxy : groups).push(item);
  });
  const group = groups.find((item) => item.name === groupName);
  if (!group) fail("机场专属策略组不存在");
  const oldNames = csv(group.value).slice(1);
  if (!oldNames.length) fail("机场专属策略组为空");
  const proxyNames = new Set(proxy.map((item) => item.name));
  const groupNames = new Set(groups.map((item) => item.name));
  if (oldNames.some((name) => !proxyNames.has(name) || groupNames.has(name)))
    fail("机场专属策略组只能包含真实节点");
  return { lines, proxy, groups, group, oldNames };
};

const surgeProxy = (node: Proxy) => {
  const password = text(node.password);
  const server = text(node.server);
  if (node.type==="anytls" && (!password || invalidText(password))) fail("AnyTLS 节点缺少密码");
  if (/[=,\r\n]/.test(node.name) || /[=,\r\n]/.test(server))
    fail("AnyTLS 节点包含 Surge 不支持的名称或服务器字符");
  const parts = [node.type, server, String(node.port)];
  if (node.type === "vless") {
    parts.push("username=" + text(node.uuid), "tls=true");
    if (node.flow) parts.push("flow=" + text(node.flow));
  } else parts.push("password=" + quote(password));
  const sni = text(node.sni || node.servername);
  if (sni && /[=,\r\n]/.test(sni)) fail("AnyTLS 节点 SNI 无效");
  if (sni) parts.push("sni=" + quote(sni));
  if (node["skip-cert-verify"] !== undefined)
    parts.push("skip-cert-verify=" + boolean(node["skip-cert-verify"]));
  return quote(node.name) + " = " + parts.join(", ");
};

export const validateAirportGroup = (client: DeviceClient, template: string, group: string) => {
  if (!group.trim() || invalidText(group)) fail("机场策略组名称无效");
  if (surgeClients.has(client)) surgeState(template, group); else yamlState(template, group);
};

export const replaceAirport = (
  client: DeviceClient, template: string, groupName: string, inputNodes: Record<string, unknown>[], enableVless = client === DeviceClient.SURGE_MAC,
  requestedReplacements: Record<string, string> = {},
) => {
  if (!groupName.trim() || invalidText(groupName)) fail("机场策略组名称无效");
  const surge = surgeClients.has(client), nodes = normalizeNodes(inputNodes, surge, enableVless);
  const newNames = nodes.map((node) => node.name);
  if (!surge) {
    const { doc, proxies, groups, group, oldNames } = yamlState(template, groupName);
    const removed = new Set(oldNames.filter((name) => !newNames.includes(name)));
    const replacements = new Map(Object.entries(requestedReplacements).flatMap(([from, to]) => {
      if (!removed.has(from)) return [];
      if (to !== from && !newNames.includes(to)) fail("节点替换映射无效");
      return [[from, to] as const];
    }));
    const retained = new Set([...replacements].filter(([from, to]) => from === to).map(([from]) => from));
    const outputNames = [...newNames, ...oldNames.filter((name) => retained.has(name))];
    const old = new Set(oldNames);
    const protectedNames = new Set([...proxies.filter((node) => !old.has(text(node.name))).map((node) => text(node.name)),
      ...groups.map((item) => text(item.name))]);
    if (newNames.some((name) => protectedNames.has(name))) fail("机场节点名称与现有配置冲突");
    doc.proxies = [...proxies.filter((node) => !old.has(text(node.name)) || retained.has(text(node.name))), ...nodes];
    for (const item of groups) item.proxies = item === group ? [...outputNames]
      : updateReferences(item.proxies, oldNames, outputNames, replacements, item.name);
    return stringify(doc, { lineWidth: 0 });
  }
  const { lines, proxy, groups, group, oldNames } = surgeState(template, groupName);
  const removedNames = new Set(oldNames.filter((name) => !newNames.includes(name)));
  const replacementMap = new Map(Object.entries(requestedReplacements).flatMap(([from, to]) => {
    if (!removedNames.has(from)) return [];
    if (to !== from && !newNames.includes(to)) fail("节点替换映射无效");
    return [[from, to] as const];
  }));
  const retained = new Set([...replacementMap].filter(([from, to]) => from === to).map(([from]) => from));
  const outputNames = [...newNames, ...oldNames.filter((name) => retained.has(name))];
  const old = new Set(oldNames);
  const protectedNames = new Set([...proxy.filter((item) => !old.has(item.name)).map((item) => item.name),
    ...groups.map((item) => item.name)]);
  if (newNames.some((name) => protectedNames.has(name))) fail("机场节点名称与现有配置冲突");
  const remove = new Set(proxy.filter((item) => old.has(item.name) && !retained.has(item.name)).map((item) => item.index));
  const insertAt = Math.min(...remove), replacements = new Map<number, string>();
  for (const item of groups) {
    const values = csv(item.value);
    if (item !== group && !values.slice(1).some(name => old.has(name))) continue;
    const members = item === group ? outputNames
      : updateReferences(values.slice(1), oldNames, outputNames, replacementMap, item.name);
    replacements.set(item.index, quote(item.name) + " = " + [values[0], ...members].map(quote).join(", "));
  }
  const output: string[] = [];
  lines.forEach((line, index) => {
    if (index === insertAt) output.push(...nodes.map(surgeProxy));
    if (!remove.has(index)) output.push(replacements.get(index) ?? line);
  });
  return output.join("\n");
};
