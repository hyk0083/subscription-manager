import { BadRequestException } from "@nestjs/common";
import type { ManagedPolicy } from "./managed-policy";

const types = new Set<ManagedPolicy["type"]>([
  "select", "url-test", "fallback", "load-balance", "smart", "subnet", "random",
]);
const failures = new Set<NonNullable<ManagedPolicy["fail"]>>(["stop", "backup", "single", "reject"]);
const allowed = new Set([
  "name", "type", "members", "refs", "airports", "regions", "interval", "tolerance",
  "via", "fail", "backup", "wifi", "wifiRoute", "defaultRoute",
]);

function invalid(message: string): never { throw new BadRequestException(message); }

function object(input: unknown) {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("策略组格式无效");
  const source = input as Record<string, unknown>;
  if (Object.keys(source).some(key => !allowed.has(key))) invalid("策略组包含不支持的字段");
  return source;
}

function label(input: unknown, title: string, maximum = 128) {
  if (typeof input !== "string") invalid(`${title}无效`);
  const value = input.trim();
  if (!value || /^[#;[\]]/.test(value) || /["\\]/.test(value) || value.length > maximum || /[\x00-\x1f\x7f,=]/.test(value) || value.includes("://"))
    invalid(`${title}为空、过长或包含不安全字符`);
  return value;
}

function optionalLabel(input: unknown, title: string, maximum = 128) {
  return input === undefined || input === null || input === "" ? undefined : label(input, title, maximum);
}

function list(input: unknown, title: string, maximum = 2_000) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > maximum) invalid(`${title}格式或数量无效`);
  const values = input.map(value => label(value, title, 256));
  if (new Set(values).size !== values.length) invalid(`${title}不能包含重复项`);
  return values;
}

function integer(input: unknown, fallback: number, minimum: number, maximum: number, title: string) {
  const value = input === undefined ? fallback : Number(input);
  if (!Number.isInteger(value) || value < minimum || value > maximum) invalid(`${title}超出范围`);
  return value;
}

export function parseManagedPolicy(input: unknown): ManagedPolicy {
  const source = object(input);
  const type = source.type;
  if (typeof type !== "string" || !types.has(type as ManagedPolicy["type"])) invalid("策略组运行方式无效");
  const members = list(source.members, "指定节点");
  const refs = list(source.refs, "引用策略组");
  const airports = list(source.airports, "机场筛选", 128);
  const regions = list(source.regions, "地区筛选", 128);
  if (!members.length && !refs.length && !airports.length && !regions.length)
    invalid("请至少添加一个节点、策略组或筛选条件");

  const result: ManagedPolicy = {
    id: "", ownerId: null, name: label(source.name, "策略组名称", 80),
    type: type as ManagedPolicy["type"], members, refs, airports, regions,
    interval: integer(source.interval, 600, 60, 86_400, "测速间隔"),
    tolerance: integer(source.tolerance, 100, 0, 60_000, "容差"),
  };
  const via = optionalLabel(source.via, "前置代理");
  const backup = optionalLabel(source.backup, "备用策略组");
  const fail = source.fail === undefined ? undefined : source.fail;
  if (fail !== undefined && (typeof fail !== "string" || !failures.has(fail as NonNullable<ManagedPolicy["fail"]>)))
    invalid("代理链降级方式无效");
  if (via) {
    result.via = via;
    result.fail = (fail as ManagedPolicy["fail"] | undefined) ?? "stop";
    if (result.fail === "backup") {
      if (!backup || backup === via) invalid("备用策略组必须填写且不能与前置代理相同");
      result.backup = backup;
    } else if (backup) invalid("当前降级方式不能设置备用策略组");
  } else if (fail !== undefined || backup) invalid("请先设置前置代理");

  const wifi = optionalLabel(source.wifi, "Wi-Fi 名称", 32);
  const wifiRoute = optionalLabel(source.wifiRoute, "匹配线路");
  const defaultRoute = optionalLabel(source.defaultRoute, "默认线路");
  if (result.type === "subnet") {
    if (!wifi || !wifiRoute || !defaultRoute || wifiRoute === defaultRoute)
      invalid("网络切换需要 Wi-Fi 名称及两个不同的线路");
    const choices = new Set([...members, ...refs]);
    if (!choices.has(wifiRoute) || !choices.has(defaultRoute)) invalid("网络切换线路必须来自当前组成员");
    result.wifi = wifi; result.wifiRoute = wifiRoute; result.defaultRoute = defaultRoute;
  } else if (wifi || wifiRoute || defaultRoute) invalid("只有网络切换组可以设置 Wi-Fi 线路");
  return result;
}

export function validatePolicyGraph(groups: ManagedPolicy[]) {
  const ids = new Set<string>(), names = new Map<string, ManagedPolicy>();
  for (const group of groups) {
    if (!group.id || ids.has(group.id)) invalid("策略组 ID 为空或重复");
    if (names.has(group.name)) invalid(`策略组名称重复：${group.name}`);
    ids.add(group.id); names.set(group.name, group);
    if (group.members.includes(group.name) || group.refs.includes(group.name) || group.via === group.name || group.backup === group.name)
      invalid(`策略组「${group.name}」不能引用自己`);
    if (group.via && (group.members.includes(group.via) || group.refs.includes(group.via)))
      invalid(`策略组「${group.name}」的前置代理不能同时作为出口成员`);
  }

  const edges = (group: ManagedPolicy) => [...group.refs, group.via, group.backup]
    .filter((value): value is string => Boolean(value))
    .map(value => names.get(value)).filter((value): value is ManagedPolicy => Boolean(value));
  for (const group of groups) if (group.ownerId === null)
    for (const target of edges(group)) if (target.ownerId !== null)
      invalid(`公共策略组「${group.name}」不能引用个人策略组「${target.name}」`);

  const visiting = new Set<string>(), visited = new Set<string>();
  const walk = (group: ManagedPolicy) => {
    if (visiting.has(group.id)) invalid(`策略组存在循环引用：${group.name}`);
    if (visited.has(group.id)) return;
    visiting.add(group.id);
    for (const target of edges(group)) walk(target);
    visiting.delete(group.id); visited.add(group.id);
  };
  for (const group of groups) walk(group);

  const exits = (group: ManagedPolicy, seen = new Set<string>()): Set<string> => {
    if (seen.has(group.id)) return new Set();
    const next = seen.add(group.id), result = new Set(group.members);
    for (const name of group.refs) {
      const target = names.get(name);
      if (target) for (const member of exits(target, next)) result.add(member);
    }
    return result;
  };
  for (const group of groups) if (group.via) {
    const output = exits(group), via = names.get(group.via);
    const upstream = via ? exits(via) : new Set([group.via]);
    if ([...upstream].some(member => output.has(member))) invalid(`策略组「${group.name}」的前置线路与出口重复`);
  }
}
