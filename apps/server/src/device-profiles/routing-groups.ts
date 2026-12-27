import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse, stringify } from "yaml";
import { regionForNodeName } from "../proxy-nodes/region-detector";
import { Action } from "./routing-types";

type InputGroup = { name: string; action: Action };
type GroupShape = { name: string; type: string; proxies: string[]; [key: string]: unknown };

const yamlClients = new Set<DeviceClient>([
  DeviceClient.OPENCLASH,
  DeviceClient.CLASH_VERGE,
  DeviceClient.STASH,
  DeviceClient.SHADOWROCKET,
]);
const allowedTypes = new Set(["select", "fallback", "url-test", "load-balance"]);
const groupNamePattern = /^SM-[^,=\[\]#;\r\n\0]{1,112}$/u;
const testUrl = "http://www.gstatic.com/generate_204";

function fail(message: string): never {
  throw new BadRequestException(message);
}

const text = (value: unknown, label: string) => {
  if (typeof value !== "string" || !value.trim() || /[\r\n\0]/.test(value))
    fail(`${label}无效`);
  return value.trim();
};

const stringList = (value: unknown, label: string) => {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${label}必须是列表`);
  const values = value.map((item) => text(item, label));
  if (new Set(values).size !== values.length) fail(`${label}不能重复`);
  return values;
};

const positiveInteger = (value: unknown, fallback: number, label: string) => {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || Number(value) < 1 || Number(value) > 86400)
    fail(`${label}必须是 1 到 86400 的整数`);
  return Number(value);
};

const tolerance = (value: unknown) => {
  if (value === undefined) return undefined;
  if (!Number.isInteger(value) || Number(value) < 0 || Number(value) > 65535)
    fail("测速容差必须是 0 到 65535 的整数");
  return Number(value);
};

const csv = (line: string) => {
  const values: string[] = [];
  let value = "", quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (character === "," && !quoted) {
      values.push(value.trim()); value = "";
    } else value += character;
  }
  if (quoted) fail("Surge 模板包含未闭合的引号");
  values.push(value.trim());
  return values;
};

const quote = (value: string) => /[,"]|^\s|\s$/.test(value)
  ? `"${value.replace(/"/g, '""')}"` : value;

type ParsedTemplate = {
  nodes: string[];
  groups: Map<string, string[]>;
  render: (groups: Array<{ name: string; action: Action; members: string[] }>) => string;
};

const parseYaml = (template: string): ParsedTemplate => {
  let value: unknown;
  try { value = parse(template); } catch { fail("客户端 YAML 模板无效"); }
  if (!value || typeof value !== "object") fail("客户端 YAML 模板无效");
  const document = value as Record<string, unknown>;
  const proxies = document.proxies;
  const proxyGroups = document["proxy-groups"];
  if (!Array.isArray(proxies) || !Array.isArray(proxyGroups))
    fail("客户端 YAML 模板缺少节点或策略组");
  const nodes = proxies.map((proxy) => {
    if (!proxy || typeof proxy !== "object") fail("客户端 YAML 节点格式无效");
    return text((proxy as Record<string, unknown>).name, "节点名称");
  });
  const rawGroups = proxyGroups.map((group) => {
    if (!group || typeof group !== "object") fail("客户端 YAML 策略组格式无效");
    const source = group as Record<string, unknown>;
    return {
      source,
      name: text(source.name, "策略组名称"),
      members: stringList(source.proxies, "策略组成员"),
    };
  });
  if (new Set(nodes).size !== nodes.length ||
      new Set(rawGroups.map((group) => group.name)).size !== rawGroups.length)
    fail("客户端模板包含重复的节点或策略组名称");
  const groups = new Map(rawGroups.map((group) => [group.name, group.members]));
  return {
    nodes,
    groups,
    render: (compiled) => {
      const additions = compiled.map(({ name, action, members }) => {
        const group: GroupShape = { name, type: action.type, proxies: members };
        if (action.type !== "select") {
          group.url = testUrl;
          group.interval = positiveInteger(action.interval, 300, "测速间隔");
        }
        const nextTolerance = tolerance(action.tolerance);
        if (action.type === "url-test" && nextTolerance !== undefined)
          group.tolerance = nextTolerance;
        if (action.type === "load-balance") group.strategy = "consistent-hashing";
        return group;
      });
      document["proxy-groups"] = [...proxyGroups, ...additions];
      return stringify(document, { lineWidth: 0 });
    },
  };
};

type SurgeEntry = { name: string; members: string[] };
const parseSurge = (template: string): ParsedTemplate => {
  const lines = template.split(/\r?\n/);
  const nodes: string[] = [], entries: SurgeEntry[] = [];
  let section = "", groupHeading = -1, groupEnd = lines.length;
  lines.forEach((line, index) => {
    const heading = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1]?.toLowerCase();
    if (heading) {
      if (section === "proxy group" && groupEnd === lines.length) groupEnd = index;
      section = heading;
      if (heading === "proxy group") groupHeading = index;
      return;
    }
    const separator = line.indexOf("=");
    if (separator < 1 || !["proxy", "proxy group"].includes(section)) return;
    const left = csv(line.slice(0, separator));
    if (left.length !== 1) fail("Surge 模板名称无效");
    const entryName = text(left[0], section === "proxy" ? "节点名称" : "策略组名称");
    if (section === "proxy") nodes.push(entryName);
    else entries.push({ name: entryName, members: csv(line.slice(separator + 1)).slice(1) });
  });
  if (groupHeading < 0) fail("Surge 模板缺少 [Proxy Group] 段");
  if (new Set(nodes).size !== nodes.length || new Set(entries.map((entry) => entry.name)).size !== entries.length)
    fail("客户端模板包含重复的节点或策略组名称");
  const allNames = new Set([...nodes, ...entries.map((entry) => entry.name), "DIRECT", "REJECT"]);
  const option = /^[A-Za-z][A-Za-z0-9_-]*=/;
  const groups = new Map(entries.map((entry) => [entry.name, entry.members.filter((member) => {
    if (allNames.has(member)) return true;
    if (option.test(member)) return false;
    fail(`Surge 策略组「${entry.name}」引用了未知成员`);
  })]));
  return {
    nodes,
    groups,
    render: (compiled) => {
      if (compiled.some((group) => group.action.type === "load-balance"))
        fail("Surge 不支持此动态负载均衡策略");
      const output = compiled.map(({ name, action, members }) => {
        const tokens = [action.type, ...members];
        if (action.type !== "select") {
          tokens.push(`url=${testUrl}`, `interval=${positiveInteger(action.interval, 300, "测速间隔")}`);
        }
        const nextTolerance = tolerance(action.tolerance);
        if (action.type === "url-test" && nextTolerance !== undefined)
          tokens.push(`tolerance=${nextTolerance}`);
        return `${quote(name)} = ${tokens.map(quote).join(", ")}`;
      });
      const eol = template.includes("\r\n") ? "\r\n" : "\n";
      const next = [...lines];
      next.splice(groupEnd, 0, ...output);
      return next.join(eol);
    },
  };
};

const resolveGroups = (parsed: ParsedTemplate, input: InputGroup[]) => {
  if (!Array.isArray(input)) fail("动态策略组必须是列表");
  const names = input.map((group) => text(group?.name, "动态策略组名称"));
  if (names.some((group) => !groupNamePattern.test(group)))
    fail("动态策略组名称必须以 SM- 开头且不能包含特殊字符");
  if (new Set(names).size !== names.length) fail("动态策略组名称不能重复");
  const nodes = new Set(parsed.nodes), existingGroups = new Set(parsed.groups.keys());
  if (names.some((group) => nodes.has(group) || existingGroups.has(group)))
    fail("动态策略组名称与客户端现有名称冲突");
  const generated = new Set(names);
  const universe = new Set([...nodes, ...existingGroups, ...generated, "DIRECT", "REJECT"]);

  return input.map((group, index) => {
    const action = group.action;
    if (!action || !allowedTypes.has(action.type)) fail("动态策略组类型无效");
    const airports = stringList(action.airports, "机场筛选");
    const regions = stringList(action.regions, "地区筛选");
    const explicit = stringList(action.members, "指定成员");
    const airportNodes = new Set<string>();
    for (const airport of airports) {
      const members = parsed.groups.get(airport);
      if (!members) fail(`机场分组「${airport}」不存在`);
      for (const member of members) {
        if (!nodes.has(member)) fail(`机场分组「${airport}」必须只包含真实节点`);
        airportNodes.add(member);
      }
    }
    for (const member of explicit)
      if (!universe.has(member)) fail(`指定成员「${member}」不存在`);

    const regionSet = new Set(regions);
    const filtered = airports.length || regions.length
      ? parsed.nodes.filter((node) =>
        (!airports.length || airportNodes.has(node)) &&
        (!regions.length || regionSet.has(regionForNodeName(node))))
      : [];
    const excluded = new Set(stringList(action.excludedMembers, "排除节点"));
    const members = [...new Set([...filtered, ...explicit])].filter(m=>!excluded.has(m));
    if (!members.length) fail(`动态策略组「${names[index]}」没有可用成员`);
    positiveInteger(action.interval, 300, "测速间隔");
    tolerance(action.tolerance);
    return { name: names[index], action, members };
  });
};

const checkCycles = (parsed: ParsedTemplate, compiled: ReturnType<typeof resolveGroups>) => {
  const generated = new Set(compiled.map((group) => group.name));
  const graph = new Map<string, string[]>(parsed.groups);
  for (const group of compiled) graph.set(group.name, group.members.filter((member) => graph.has(member) || generated.has(member)));
  const visiting = new Set<string>(), visited = new Set<string>();
  const visit = (name: string) => {
    if (visiting.has(name)) fail("动态策略组存在循环引用");
    if (visited.has(name)) return;
    visiting.add(name);
    for (const child of graph.get(name) || []) visit(child);
    visiting.delete(name); visited.add(name);
  };
  for (const name of generated) visit(name);
};

export const applyGroups = (client: DeviceClient, template: string, groups: InputGroup[]) => {
  if (!template.trim()) fail("客户端模板不能为空");
  const parsed = yamlClients.has(client) ? parseYaml(template) : parseSurge(template);
  const compiled = resolveGroups(parsed, groups);
  checkCycles(parsed, compiled);
  if (!compiled.length) return template;
  return parsed.render(compiled);
};
