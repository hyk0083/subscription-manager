import { stringify } from "yaml";
import { clashProxy, RenderNode } from "./client-adapter";
import { matchesNodeRegion } from "../proxy-nodes/region-detector";

export type ConfigGroup = {
  id: string;
  name: string;
  type: "select" | "url-test" | "fallback" | "load-balance" | "direct" | "reject";
  nodeIds?: string[];
  regions?: string[];
  protocols?: string[];
  groupRefs?: string[];
  isFinal?: boolean;
  url?: string;
  interval?: number;
  tolerance?: number;
  enabled?: boolean;
};
export type ConfigRule = {
  id: string;
  type: string;
  value: string;
  groupId?: string;
  noResolve?: boolean;
  dnsResolver?: "system";
  enabled?: boolean;
};
export type GeneratedConfigDefinition = {
  name?: string;
  groups?: ConfigGroup[];
  rules?: ConfigRule[];
  finalGroupId?: string;
};

const groupTypes = new Set(["select", "url-test", "fallback", "load-balance", "direct", "reject"]);
// This is deliberately applied only while rendering the subscription YAML.
// ACL4SSR sync owns the stored policy groups, but it must not be able to turn
// an iOS profile back into an always-on, five-minute latency-test workload.
const POWER_SAVING_TEST_INTERVAL = 900;
const stringList = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
const safeText = (value: unknown, maximum = 160) =>
  typeof value === "string" ? value.trim().replace(/[\r\n]+/g, " ").slice(0, maximum) : "";
const uniqueValues = <T>(values: T[]) => [...new Set(values)];

export const emptyGeneratedConfig = (): GeneratedConfigDefinition => ({
  name: "我的配置",
  groups: [
    {
      id: "main",
      name: "节点选择",
      type: "select",
    },
  ],
  rules: [],
  finalGroupId: "main",
});

export const generatedConfigFrom = (value: unknown): GeneratedConfigDefinition => {
  const root = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  const nested = root.generatedConfig;
  const raw = nested && typeof nested === "object" ? (nested as Record<string, unknown>) : root;
  const groups = Array.isArray(raw.groups)
    ? raw.groups.map((value, index) => {
        const item = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
        return {
          id: safeText(item.id, 80) || `group-${index + 1}`,
          name: safeText(item.name, 80) || `分组 ${index + 1}`,
          type: groupTypes.has(safeText(item.type, 30))
            ? (safeText(item.type, 30) as ConfigGroup["type"])
            : "select",
          nodeIds: stringList(item.nodeIds),
          regions: stringList(item.regions),
          protocols: stringList(item.protocols),
          groupRefs: stringList(item.groupRefs),
          isFinal: item.isFinal === true,
          url: safeText(item.url, 300),
          interval: typeof item.interval === "number" && Number.isFinite(item.interval) ? item.interval : undefined,
          tolerance: typeof item.tolerance === "number" && Number.isFinite(item.tolerance) ? item.tolerance : undefined,
          enabled: item.enabled !== false,
        };
      })
    : [];
  const rules = Array.isArray(raw.rules)
    ? raw.rules.map((value, index) => {
        const item = value && typeof value === "object" ? (value as Record<string, unknown>) : {};
        return {
          id: safeText(item.id, 80) || `rule-${index + 1}`,
          type: safeText(item.type, 40).toUpperCase(),
          value: safeText(item.value, 512),
          groupId: safeText(item.groupId, 80) || undefined,
          noResolve: item.noResolve === true,
          dnsResolver: item.dnsResolver === "system" ? "system" as const : undefined,
          enabled: item.enabled !== false,
        };
      })
    : [];
  if (!groups.length) return emptyGeneratedConfig();
  return {
    name: safeText(raw.name, 80) || "我的配置",
    groups,
    rules,
    finalGroupId: safeText(raw.finalGroupId, 80) || groups[0].id,
  };
};

export type StoredFlow = { id: string; type: string; value: string; noResolve: boolean; dnsResolver?: string | null; enabled: boolean };
export type StoredGroup = {
  id: string; name: string; type: string; nodeIds: unknown; regions: unknown; protocols: unknown;
  groupRefs?: unknown; isFinal?: boolean; testUrl: string | null; interval: number | null; tolerance: number | null; enabled: boolean; flows: StoredFlow[];
};
export type StoredRuleSet = { id: string; name: string; enabled: boolean; groups: StoredGroup[] };
export type RuleConflict = {
  key: string;
  winnerGroupName: string;
  overriddenGroupName: string;
  reason: "DUPLICATE" | "OVERRIDDEN";
};

type RuleEntry = {
  rule: StoredFlow;
  groupId: string;
  groupName: string;
  target: string;
  layer: number;
  order: number;
};

const flowKey = (flow: StoredFlow) =>
  `${flow.type.toUpperCase()}|${flow.value.trim().toLowerCase()}|${flow.noResolve ? "no-resolve" : "resolve"}`;
const flowSpecificity = (flow: StoredFlow) =>
  flow.type === "DOMAIN" ? 4 : flow.type === "DOMAIN-SUFFIX" ? 3 : flow.type === "DOMAIN-KEYWORD" ? 2 : 1;
const genericRouteGroupNames = new Set(["节点选择", "手动切换", "自动选择", "漏网之鱼"]);
const normalizedGroupName = (name: string) =>
  name.replace(/^[^\p{L}\p{N}]+/u, "").trim();
const isGenericRouteGroup = (name: string) => genericRouteGroupNames.has(normalizedGroupName(name));

/**
 * Combines one complete routing plan with appended library groups. Appended
 * groups are intentionally evaluated first, so they can explicitly override
 * a plan without silently relying on database ordering.
 */
export const composeGeneratedConfigFromRulePlan = (
  name: string,
  plan: StoredRuleSet | undefined,
  appendedGroups: StoredGroup[],
): { definition: GeneratedConfigDefinition; conflicts: RuleConflict[] } => {
  const sources = [
    ...appendedGroups.filter((group) => group.enabled).map((group) => ({
      id: `append:${group.id}`,
      label: group.name,
      layer: 0,
      group,
    })),
    ...(plan?.enabled ? plan.groups.filter((group) => group.enabled).map((group) => ({
      id: `plan:${plan.id}:${group.id}`,
      label: plan.name,
      layer: 1,
      group,
    })) : []),
  ];
  const groupNameCounts = new Map<string, number>();
  for (const source of sources)
    groupNameCounts.set(source.group.name, (groupNameCounts.get(source.group.name) || 0) + 1);

  const resolvedNames = new Map(
    sources.map((source) => [
      source.id,
      groupNameCounts.get(source.group.name) === 1
        ? source.group.name
        : `${source.group.name}（${source.label}）`.slice(0, 160),
    ]),
  );
  const namesBySourceAndLabel = new Map(
    sources.map((source) => [`${source.layer}:${source.group.name}`, resolvedNames.get(source.id) || source.group.name]),
  );
  const groups: ConfigGroup[] = sources.map((source) => ({
    id: source.id,
    name: resolvedNames.get(source.id) || source.group.name,
    type: groupTypes.has(source.group.type) ? (source.group.type as ConfigGroup["type"]) : "select",
    nodeIds: stringList(source.group.nodeIds),
    regions: stringList(source.group.regions),
    protocols: stringList(source.group.protocols),
    groupRefs: stringList(source.group.groupRefs).map((reference) =>
      namesBySourceAndLabel.get(`${source.layer}:${reference}`) || reference,
    ),
    isFinal: source.layer === 1 && source.group.isFinal,
    url: source.group.testUrl || undefined,
    interval: source.group.interval || undefined,
    tolerance: source.group.tolerance || undefined,
  }));

  const entries: RuleEntry[] = [];
  let order = 0;
  for (const source of sources) {
    for (const flow of source.group.flows.filter((item) => item.enabled && item.type !== "MATCH" && item.value.trim())) {
      entries.push({
        rule: flow,
        groupId: source.id,
        groupName: resolvedNames.get(source.id) || source.group.name,
        target: source.group.type === "direct" ? "DIRECT" : source.group.type === "reject" ? "REJECT" : (resolvedNames.get(source.id) || source.group.name),
        layer: source.layer,
        order: order++,
      });
    }
  }
  entries.sort((left, right) =>
    left.layer - right.layer ||
    Number(isGenericRouteGroup(left.groupName)) - Number(isGenericRouteGroup(right.groupName)) ||
    flowSpecificity(right.rule) - flowSpecificity(left.rule) ||
    left.order - right.order,
  );
  const seen = new Map<string, RuleEntry>();
  const conflicts: RuleConflict[] = [];
  const rules: ConfigRule[] = [];
  for (const entry of entries) {
    const key = flowKey(entry.rule);
    const winner = seen.get(key);
    if (winner) {
      conflicts.push({
        key,
        winnerGroupName: winner.groupName,
        overriddenGroupName: entry.groupName,
        reason: winner.target === entry.target ? "DUPLICATE" : "OVERRIDDEN",
      });
      continue;
    }
    seen.set(key, entry);
    rules.push({
      id: entry.rule.id,
      type: entry.rule.type,
      value: entry.rule.value,
      groupId: entry.groupId,
      noResolve: entry.rule.noResolve,
      dnsResolver: entry.rule.dnsResolver === "system" ? "system" : undefined,
    });
  }
  if (!groups.length) groups.push({ id: "default", name: "默认策略", type: "select" });
  const finalGroup = groups.find((group) => group.isFinal) || groups.find((group) => group.id.startsWith("plan:")) || groups[0];
  return { definition: { name: name || "我的配置", groups, rules, finalGroupId: finalGroup.id }, conflicts };
};

/** Converts reusable rule-set records to one isolated subscription configuration. */
export const generatedConfigFromRuleSets = (
  name: string,
  ruleSets: StoredRuleSet[],
): GeneratedConfigDefinition => {
  const enabledRuleSets = ruleSets.filter((item) => item.enabled);
  const groupNameCounts = new Map<string, number>();
  for (const ruleSet of enabledRuleSets) {
    for (const group of ruleSet.groups.filter((item) => item.enabled)) {
      groupNameCounts.set(group.name, (groupNameCounts.get(group.name) || 0) + 1);
    }
  }
  const groups: ConfigGroup[] = [];
  const rules: ConfigRule[] = [];
  for (const ruleSet of enabledRuleSets) {
    const enabledGroups = ruleSet.groups.filter((item) => item.enabled);
    const resolvedNames = new Map(
      enabledGroups.map((group) => [
        group.name,
        groupNameCounts.get(group.name) === 1
          ? group.name
          : `${group.name}（${ruleSet.name}）`.slice(0, 160),
      ]),
    );
    for (const group of enabledGroups) {
      const groupId = `${ruleSet.id}:${group.id}`;
      groups.push({
        id: groupId,
        name: resolvedNames.get(group.name) || group.name,
        type: groupTypes.has(group.type) ? (group.type as ConfigGroup["type"]) : "select",
        nodeIds: stringList(group.nodeIds),
        regions: stringList(group.regions),
        protocols: stringList(group.protocols),
        groupRefs: stringList(group.groupRefs).map((reference) =>
          resolvedNames.get(reference) || reference,
        ),
        isFinal: group.isFinal,
        url: group.testUrl || undefined,
        interval: group.interval || undefined,
        tolerance: group.tolerance || undefined,
      });
      for (const flow of group.flows.filter((item) => item.enabled)) {
        rules.push({ id: flow.id, type: flow.type, value: flow.value, groupId, noResolve: flow.noResolve, dnsResolver: flow.dnsResolver === "system" ? "system" : undefined });
      }
    }
  }
  if (!groups.length) groups.push({ id: "default", name: "默认策略", type: "select" });
  const finalGroup = [...groups].reverse().find((group) => group.isFinal) || groups[0];
  return { name: name || "我的配置", groups, rules, finalGroupId: finalGroup.id };
};

/** Builds a self-contained Clash-compatible configuration from node references. */
export class ConfigurationRenderer {
  render(nodes: RenderNode[], definition: GeneratedConfigDefinition) {
    const names = new Set<string>();
    const normalizedNodes = nodes.map((node) => {
      let name = node.name || "未命名节点";
      let suffix = 2;
      while (names.has(name)) name = `${node.name} ${suffix++}`;
      names.add(name);
      return { ...node, name };
    });
    const groups = definition.groups?.filter((group) => group.enabled !== false) || [];
    const availableGroups = groups.length ? groups : emptyGeneratedConfig().groups || [];
    const groupNames = new Map(availableGroups.map((group) => [
      group.id,
      group.type === "direct" ? "DIRECT" : group.type === "reject" ? "REJECT" : group.name,
    ]));
    const groupNamesByLabel = new Map(availableGroups.map((group) => [group.name, group.type === "direct" ? "DIRECT" : group.type === "reject" ? "REJECT" : group.name]));
    const groupsByName = new Map(availableGroups.map((group) => [group.name, group]));
    const selectedNodesByGroupId = new Map(
      availableGroups.map((group) => [group.id, this.matchNodes(group, normalizedNodes)]),
    );
    const proxyGroups = availableGroups
      .filter((group) => !["direct", "reject"].includes(group.type))
      .map((group) => {
      const coveredNodeNames = new Set(
        (group.groupRefs || []).flatMap((reference) =>
          (selectedNodesByGroupId.get(groupsByName.get(reference)?.id || "") || []).map((node) => node.name),
        ),
      );
      const selected = (selectedNodesByGroupId.get(group.id) || [])
        .filter((node) => !coveredNodeNames.has(node.name))
        .map((node) => node.name);
      const referencedGroups = uniqueValues((group.groupRefs || [])
        .map((name) => groupNamesByLabel.get(name) || name)
        .filter((name) => name && name !== group.name));
      const output: Record<string, unknown> = {
        name: group.name,
        type: group.type,
        proxies: uniqueValues([...referencedGroups, ...(selected.length ? selected : ["DIRECT"])]),
      };
      if (["url-test", "fallback", "load-balance"].includes(group.type)) {
        output.url = group.url || "https://www.gstatic.com/generate_204";
        output.interval = Math.max(POWER_SAVING_TEST_INTERVAL, group.interval || 0);
        if (group.type === "url-test") output.tolerance = Math.max(0, group.tolerance || 50);
        output.lazy = true;
      }
        return output;
      });
    const fallbackGroup =
      groupNames.get(definition.finalGroupId || "") || availableGroups[0]?.name || "DIRECT";
    const rules = (definition.rules || [])
      .filter(
        (rule) =>
          rule.enabled !== false &&
          /^[A-Z-]+$/.test(rule.type) &&
          Boolean(rule.value),
      )
      .map((rule) => {
        const target = groupNames.get(rule.groupId || "") || fallbackGroup;
        return [rule.type, rule.value, target, ...(rule.noResolve ? ["no-resolve"] : [])].join(",");
      });
    rules.push(`MATCH,${fallbackGroup}`);
    const systemDnsDomains = uniqueValues((definition.rules || [])
      .filter((rule) => rule.enabled !== false && rule.dnsResolver === "system" && ["DOMAIN", "DOMAIN-SUFFIX"].includes(rule.type))
      .map((rule) => rule.type === "DOMAIN-SUFFIX" ? `+.${rule.value.trim().replace(/^\.+/, "")}` : rule.value.trim())
      .filter(Boolean));
    const dns = systemDnsDomains.length
      ? { "nameserver-policy": Object.fromEntries(systemDnsDomains.map((domain) => [domain, "system"])), "fake-ip-filter": systemDnsDomains }
      : undefined;
    return stringify({
      "profile-name": definition.name || "我的配置",
      ...(dns ? { dns } : {}),
      proxies: normalizedNodes.map(clashProxy),
      "proxy-groups": proxyGroups,
      rules,
    });
  }

  private matchNodes(group: ConfigGroup, nodes: RenderNode[]) {
    const nodeIds = new Set(group.nodeIds || []);
    const regions = new Set(group.regions || []);
    const protocols = new Set(group.protocols || []);
    if (!nodeIds.size && !regions.size && !protocols.size) return nodes;
    return nodes.filter(
      (node) =>
        nodeIds.has(node.id || "") ||
        matchesNodeRegion(node, regions) ||
        protocols.has(node.protocol),
    );
  }
}
