import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { parse, stringify } from "yaml";
import { regionForNodeName } from "../proxy-nodes/region-detector";
import { ManagedPolicy } from "./managed-policy";

type YamlProxy = Record<string, unknown> & { name: string };
type YamlGroup = Record<string, unknown> & { name: string; type: string; proxies: string[] };
type SurgeGroup = { name: string; type: string; members: string[]; options: string[] };
const yamlClients = new Set<DeviceClient>([
  DeviceClient.OPENCLASH, DeviceClient.CLASH_VERGE, DeviceClient.STASH, DeviceClient.SHADOWROCKET,
]);
const testUrl = "http://www.gstatic.com/generate_204";

function fail(message: string): never { throw new BadRequestException(message); }
const clean = (value: unknown, label: string) => {
  if (typeof value !== "string" || !value.trim() || /[\r\n\0]/.test(value)) fail(`${label}无效`);
  return value.trim();
};
const integer = (value: unknown, fallback: number, label: string, minimum = 1, maximum = 86400) => {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || Number(value) < minimum || Number(value) > maximum)
    fail(`${label}超出范围`);
  return Number(value);
};
const unique = <T>(values: T[]) => [...new Set(values)];
const csv = (line: string) => {
  const values: string[] = []; let value = "", quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (character === "," && !quoted) { values.push(value.trim()); value = ""; }
    else value += character;
  }
  if (quoted) fail("Surge 模板包含未闭合的引号");
  values.push(value.trim()); return values;
};
const quote = (value: string) => /[,"=]|^\s|\s$/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
const aliasName = (scope: string, member: string) => {
  const digest = createHash("sha256").update(`${scope}\0${member}`).digest("hex").slice(0, 10);
  return `SM链路-${digest}-${member}`;
};

function validateInput(input: ManagedPolicy[]) {
  if (!Array.isArray(input)) fail("策略组必须是列表");
  const names = input.map((group) => clean(group?.name, "策略组名称"));
  if (new Set(names).size !== names.length) fail("策略组名称不能重复");
  const nameSet = new Set(names);
  const byName = new Map(input.map((group) => [group.name, group]));
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (name: string) => {
    if (visiting.has(name)) fail("策略组存在循环引用");
    if (visited.has(name)) return;
    visiting.add(name);
    const group = byName.get(name);
    for (const reference of [...(group?.refs || []), group?.via, group?.backup].filter(Boolean) as string[])
      if (nameSet.has(reference)) visit(reference);
    visiting.delete(name); visited.add(name);
  };
  names.forEach(visit);
}

function downgradeType(client: DeviceClient, group: ManagedPolicy) {
  const smartClients = new Set<DeviceClient>([DeviceClient.STASH, DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS]);
  if (group.type === "smart" && !smartClients.has(client))
    return "url-test";
  if (group.type === "subnet" && !client.startsWith("SURGE")) return "select";
  if (group.type === "random" && client !== DeviceClient.SHADOWROCKET) return "load-balance";
  return group.type;
}

function membersFor(group: ManagedPolicy, nodes: string[], existingGroups: Map<string, string[]>, generated: Set<string>) {
  const nodeSet = new Set(nodes), universe = new Set([...nodes, ...existingGroups.keys(), ...generated, "DIRECT", "REJECT"]);
  const explicit = [...(group.members || []), ...(group.refs || [])].map((member) => clean(member, "策略组成员"));
  const selected: string[] = [];
  for (const member of explicit) {
    if (!universe.has(member)) {
      if (group.template && nodeSet.has(member) === false) continue;
      fail(`策略组「${group.name}」的成员「${member}」不存在`);
    }
    selected.push(member);
  }
  const airportNodes = new Set<string>();
  for (const airport of group.airports || []) {
    const members = existingGroups.get(airport);
    if (!members) fail(`策略组「${group.name}」引用的机场组「${airport}」不存在`);
    for (const member of members) {
      if (!nodeSet.has(member)) fail(`机场组「${airport}」必须只包含真实节点`);
      airportNodes.add(member);
    }
  }
  const regions = new Set(group.regions || []);
  if (airportNodes.size || regions.size)
    for (const node of nodes)
      if ((!airportNodes.size || airportNodes.has(node)) && (!regions.size || regions.has(regionForNodeName(node)))) selected.push(node);
  const result = unique(selected);
  if (!result.length) fail(`策略组「${group.name}」没有可用成员`);
  return result;
}

function fallbackMembers(group: ManagedPolicy, members: string[], universe: Set<string>) {
  if (!group.via) return members;
  if (group.fail === "single") return members;
  if (group.fail === "reject") return ["REJECT"];
  if (group.fail === "backup") {
    if (!group.backup || !universe.has(group.backup)) fail(`策略组「${group.name}」的备用策略不存在`);
    return [group.backup];
  }
  fail(`客户端不能安全保留策略组「${group.name}」的代理链，已阻止生成`);
}

function yamlOutput(client: DeviceClient, template: string, input: ManagedPolicy[]) {
  let value: unknown;
  try { value = parse(template); } catch { fail("客户端 YAML 模板无效"); }
  if (!value || typeof value !== "object" || Array.isArray(value)) fail("客户端 YAML 模板无效");
  const document = value as Record<string, unknown>;
  if (!Array.isArray(document.proxies) || !Array.isArray(document["proxy-groups"])) fail("客户端 YAML 模板缺少节点或策略组");
  const proxies = document.proxies as YamlProxy[], rawGroups = document["proxy-groups"] as YamlGroup[];
  const nodes = proxies.map((proxy) => clean(proxy?.name, "节点名称"));
  const originalGroups = new Map(rawGroups.map((group) => [clean(group?.name, "策略组名称"), (group.proxies || []).map((item) => clean(item, "策略组成员"))]));
  const originalGroupNames = new Set(originalGroups.keys());
  const generated = new Set(input.map((group) => group.name));
  const universe = new Set([...nodes, ...originalGroups.keys(), ...generated, "DIRECT", "REJECT"]);
  const proxyByName = new Map(proxies.map((proxy) => [proxy.name, proxy]));
  const groupByName = new Map(rawGroups.map((group) => [group.name, group]));
  const additions: YamlProxy[] = [], scopedGroups: YamlGroup[] = [];
  const occupied = new Set([...nodes, ...originalGroups.keys(), ...generated]);

  const scoped = (member: string, via: string, scope: string, path = new Set<string>()): string => {
    if (["DIRECT", "REJECT"].includes(member)) fail(`代理链「${scope}」不能包含 ${member}`);
    if (proxyByName.has(member)) {
      const name = aliasName(scope, member);
      const source = proxyByName.get(member)!;
      const currentDialer = source["dialer-proxy"];
      if (currentDialer !== undefined && currentDialer !== via)
        fail(`代理链「${scope}」不能覆盖节点「${member}」已有的前置代理`);
      if (occupied.has(name) && !additions.some((proxy) => proxy.name === name))
        fail(`代理链「${scope}」的内部别名发生冲突`);
      if (!additions.some((proxy) => proxy.name === name)) {
        additions.push({ ...source, name, "dialer-proxy": via });
        occupied.add(name);
      }
      return name;
    }
    const source = groupByName.get(member);
    if (!source || path.has(member)) fail(`代理链「${scope}」引用了无效或循环的成员「${member}」`);
    const name = aliasName(scope, member);
    if (occupied.has(name) && !scopedGroups.some((group) => group.name === name))
      fail(`代理链「${scope}」的内部别名发生冲突`);
    if (!scopedGroups.some((group) => group.name === name)) {
      const nextPath = new Set(path).add(member);
      scopedGroups.push({ ...source, name, proxies: source.proxies.map((child) => scoped(child, via, scope, nextPath)) });
      occupied.add(name);
    }
    return name;
  };

  const compiled: YamlGroup[] = [];
  for (const group of input) {
    let members = membersFor(group, nodes, originalGroups, generated);
    let type = downgradeType(client, group);
    if (group.type === "subnet" && type === "select") {
      if (!group.defaultRoute || !universe.has(group.defaultRoute)) fail(`策略组「${group.name}」缺少有效默认线路`);
      members = [group.defaultRoute];
    }
    if (group.via) {
      if (client === DeviceClient.SHADOWROCKET) members = fallbackMembers(group, members, universe);
      else {
        if (!universe.has(group.via)) fail(`策略组「${group.name}」的前置代理不存在`);
        members = members.map((member) => scoped(member, group.via!, group.name));
      }
    }
    const output: YamlGroup = { name: group.name, type, proxies: members };
    if (type !== "select") { output.url = testUrl; output.interval = integer(group.interval, 300, "测速间隔", 60); }
    if (type === "url-test") output.tolerance = integer(group.tolerance, 100, "测速容差", 0, 65535);
    if (type === "load-balance") output.strategy = client === DeviceClient.SHADOWROCKET && group.type === "random" ? "round-robin" : "consistent-hashing";
    compiled.push(output);
    groupByName.set(output.name, output);
  }
  const replacements = new Map([...compiled, ...scopedGroups].map((group) => [group.name, group]));
  document.proxies = [...proxies, ...additions];
  document["proxy-groups"] = [...rawGroups.map((group) => replacements.get(group.name) || group), ...[...replacements.values()].filter((group) => !originalGroupNames.has(group.name))];
  return stringify(document, { lineWidth: 0 });
}

function surgeOutput(template: string, input: ManagedPolicy[]) {
  const lines = template.split(/\r?\n/), nodes: string[] = [], groups = new Map<string, SurgeGroup>();
  const proxyRhs = new Map<string, string>();
  let section = "", proxyStart = -1, proxyEnd = lines.length, groupStart = -1, groupEnd = lines.length;
  lines.forEach((line, index) => {
    const heading = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1]?.toLowerCase();
    if (heading) {
      if (section === "proxy" && proxyEnd === lines.length) proxyEnd = index;
      if (section === "proxy group" && groupEnd === lines.length) groupEnd = index;
      section = heading;
      if (heading === "proxy") proxyStart = index;
      if (heading === "proxy group") groupStart = index;
      return;
    }
    const separator = line.indexOf("="); if (separator < 1) return;
    if (section === "proxy") {
      const name = clean(csv(line.slice(0, separator))[0], "节点名称");
      nodes.push(name); proxyRhs.set(name, line.slice(separator + 1).trim());
    }
    if (section === "proxy group") {
      const name = clean(csv(line.slice(0, separator))[0], "策略组名称");
      const tokens = csv(line.slice(separator + 1)), type = tokens.shift() || "select";
      groups.set(name, { name, type, members: tokens.filter((token) => !/^[A-Za-z][\w-]*=/.test(token)), options: tokens.filter((token) => /^[A-Za-z][\w-]*=/.test(token)) });
    }
  });
  if (proxyStart < 0 || groupStart < 0) fail("Surge 模板缺少 [Proxy] 或 [Proxy Group] 段");
  const generated = new Set(input.map((group) => group.name));
  const originalGroupNames = new Set(groups.keys());
  const originalMembers = new Map([...groups].map(([name, group]) => [name, group.members]));
  const universe = new Set([...nodes, ...groups.keys(), ...generated, "DIRECT", "REJECT"]);
  const aliasProxies = new Map<string, string>(), aliasGroups: SurgeGroup[] = [];
  const occupied = new Set([...nodes, ...groups.keys(), ...generated]);

  const scoped = (member: string, via: string, scope: string, path = new Set<string>()): string => {
    if (["DIRECT", "REJECT"].includes(member)) fail(`代理链「${scope}」不能包含 ${member}`);
    const raw = proxyRhs.get(member);
    if (raw !== undefined) {
      const name = aliasName(scope, member);
      const current = csv(raw).find((token) => token.startsWith("underlying-proxy="))?.slice("underlying-proxy=".length);
      if (current && current !== via) fail(`代理链「${scope}」不能覆盖节点「${member}」已有的前置代理`);
      if (occupied.has(name) && !aliasProxies.has(name)) fail(`代理链「${scope}」的内部别名发生冲突`);
      if (!aliasProxies.has(name)) {
        aliasProxies.set(name, current ? raw : `${raw}, underlying-proxy=${quote(via)}`);
        occupied.add(name);
      }
      return name;
    }
    const source = groups.get(member);
    if (!source || path.has(member)) fail(`代理链「${scope}」引用了无效或循环的成员「${member}」`);
    const currentUnderlying = source.options.find((option) => option.startsWith("underlying-proxy="))
      ?.slice("underlying-proxy=".length);
    if (currentUnderlying && currentUnderlying !== via)
      fail(`代理链「${scope}」不能覆盖策略组「${member}」已有的前置代理`);
    const name = aliasName(scope, member);
    if (occupied.has(name) && !aliasGroups.some((group) => group.name === name)) fail(`代理链「${scope}」的内部别名发生冲突`);
    if (!aliasGroups.some((group) => group.name === name)) {
      const nextPath = new Set(path).add(member);
      aliasGroups.push({ ...source, name, members: source.members.map((child) => scoped(child, via, scope, nextPath)) });
      occupied.add(name);
    }
    return name;
  };
  const compiled: SurgeGroup[] = [];
  for (const group of input) {
    let members = membersFor(group, nodes, originalMembers, generated), type = downgradeType(DeviceClient.SURGE_MAC, group), options: string[] = [];
    let defaultRoute = group.defaultRoute, wifiRoute = group.wifiRoute;
    if (type === "subnet" && (!defaultRoute || !group.wifi || !wifiRoute || !universe.has(defaultRoute) || !universe.has(wifiRoute)))
      fail(`策略组「${group.name}」缺少 Surge 网络切换设置`);
    if (group.via) {
      if (!universe.has(group.via)) fail(`策略组「${group.name}」的前置代理不存在`);
      if (type === "subnet") {
        defaultRoute = scoped(defaultRoute!, group.via, group.name);
        wifiRoute = scoped(wifiRoute!, group.via, group.name);
      } else members = members.map((member) => scoped(member, group.via!, group.name));
    }
    if (type === "subnet") { members = []; options = [`default=${defaultRoute}`, `SSID:${group.wifi}=${wifiRoute}`]; }
    else if (type !== "select") {
      options.push(`url=${testUrl}`, `interval=${integer(group.interval, 300, "测速间隔", 60)}`);
      if (type === "url-test") options.push(`tolerance=${integer(group.tolerance, 100, "测速容差", 0, 65535)}`);
    }
    const output = { name: group.name, type, members, options };
    compiled.push(output); groups.set(output.name, output);
  }
  const replacements = new Map([...compiled, ...aliasGroups].map((group) => [group.name, group]));
  const render = (group: SurgeGroup) => `${quote(group.name)} = ${[group.type, ...group.members.map(quote), ...group.options].join(", ")}`;
  const next = lines.map((line, index) => {
    if (index <= groupStart || index >= groupEnd) return line;
    const separator = line.indexOf("="); if (separator < 1) return line;
    const name = clean(csv(line.slice(0, separator))[0], "策略组名称");
    return replacements.has(name) ? render(replacements.get(name)!) : line;
  });
  next.splice(groupEnd, 0, ...[...replacements.values()].filter((group) => !originalGroupNames.has(group.name)).map(render));
  next.splice(proxyEnd, 0, ...[...aliasProxies].map(([name, rhs]) => `${quote(name)} = ${rhs}`));
  return next.join(template.includes("\r\n") ? "\r\n" : "\n");
}

export function applyPolicies(client: DeviceClient, template: string, groups: ManagedPolicy[]) {
  if (!template.trim()) fail("客户端模板不能为空");
  validateInput(groups);
  if (!groups.length) return template;
  return yamlClients.has(client) ? yamlOutput(client, template, groups) : surgeOutput(template, groups);
}
