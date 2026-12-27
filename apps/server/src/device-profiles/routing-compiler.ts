import { Action, Flow, Override, Reference, Rule } from "./routing-types";
import { validateFlow } from "./routing-sources";

export type CompiledRow = {
  match: string;
  domain: string;
  policy: string;
  origin: string;
  noResolve?: boolean;
};

export type CompiledGroup = { name: string; action: Action };

type Candidate = CompiledRow & { layer: "child" | "master"; order: number };
type Result = {
  rows: CompiledRow[];
  groups: CompiledGroup[];
  conflicts: string[];
  warnings: string[];
};

const customActions = new Set(["select", "url-test", "fallback", "load-balance"]);
const domainMatches = new Set(["DOMAIN", "DOMAIN-SUFFIX"]);
const unsafe = /[,\r\n\0]/;

const excludedKey = (value: string) =>
  value.trim().toLowerCase().replace(/^\+?\./, "").replace(/\.$/, "");
const flowKey = (flow: Pick<Flow, "match" | "domain">) =>
  `${flow.match.toUpperCase()}|${excludedKey(flow.domain)}`;
const rowKey = (row: CompiledRow) => `${row.match}|${row.domain}`;
const origin = (layer: "child" | "master", name: string) =>
  `${layer === "child" ? "用户" : "管理员"} · ${name}`;

const normalizeExclusions = (values: unknown, warnings: string[], label: string) => {
  if (!Array.isArray(values)) {
    warnings.push(`${label}的排除项格式无效，已忽略`);
    return new Set<string>();
  }
  const result = new Set<string>();
  for (const value of values) {
    if (typeof value !== "string" || !value.trim() || value.length > 512 || unsafe.test(value)) {
      warnings.push(`${label}包含无效排除项，已忽略`);
      continue;
    }
    result.add(excludedKey(value));
  }
  return result;
};

const safeFlows = (input: unknown, warnings: string[], label: string): Flow[] => {
  if (!Array.isArray(input)) {
    warnings.push(`${label}的规则格式无效，已忽略`);
    return [];
  }
  return input.flatMap((flow) => {
    try {
      return [validateFlow(flow as Flow)];
    } catch {
      warnings.push(`${label}包含不安全或不支持的规则，已忽略`);
      return [];
    }
  });
};

const referenceFlows = (
  reference: Reference,
  sources: Map<string, Flow[]>,
  warnings: string[],
  label: string,
) => {
  const live = reference.mode === "dynamic" ? sources.get(reference.sourceId) : undefined;
  const input = live || reference.snapshot || [];
  if (!live && reference.mode === "dynamic")
    warnings.push(`${label}的动态规则源不可用，已使用保存的快照`);
  if (!input.length) warnings.push(`${label}没有可用规则`);
  const excluded = normalizeExclusions(reference.excluded || [], warnings, label);
  return safeFlows(input, warnings, label).filter((flow) => !excluded.has(excludedKey(flow.domain)));
};

const referenceList = (
  input: unknown,
  sources: Map<string, Flow[]>,
  warnings: string[],
  label: string,
) => {
  if (!Array.isArray(input)) {
    warnings.push(`${label}的规则源格式无效，已忽略`);
    return [];
  }
  return input.flatMap((reference, index) => {
    if (!reference || typeof reference !== "object") {
      warnings.push(`${label}包含无效规则源，已忽略`);
      return [];
    }
    return referenceFlows(reference as Reference, sources, warnings, `${label}规则源 ${index + 1}`);
  });
};

const applyExclusions = (flows: Flow[], exclusions: Set<string>) =>
  flows.filter((flow) => !exclusions.has(excludedKey(flow.domain)) && !exclusions.has(flowKey(flow).toLowerCase()));

const actionPolicy = (
  action: Action,
  name: string,
  groups: Map<string, Action>,
  conflicts: string[],
  warnings: string[],
) => {
  if (action.type === "DIRECT" || action.type === "REJECT") return action.type;
  if (action.type === "policy") {
    const policy = action.policy?.trim() || "";
    if (!policy || policy.length > 128 || unsafe.test(policy)) {
      warnings.push(`规则「${name}」引用的策略无效，已忽略`);
      return undefined;
    }
    return policy;
  }
  if (!customActions.has(action.type)) {
    warnings.push(`规则「${name}」的动作类型无效，已忽略`);
    return undefined;
  }
  const groupName = `SM-${name.trim()}`;
  if (!name.trim() || groupName.length > 128 || unsafe.test(groupName)) {
    warnings.push(`规则「${name || "未命名"}」无法生成安全策略组，已忽略`);
    return undefined;
  }
  const existing = groups.get(groupName);
  if (existing && JSON.stringify(existing) !== JSON.stringify(action))
    conflicts.push(`策略组「${groupName}」被定义为不同动作`);
  else if (!existing) groups.set(groupName, action);
  return groupName;
};

const sortLayer = (rows: Candidate[]) => {
  const domains = rows.filter((row) => domainMatches.has(row.match));
  const other = rows.filter((row) => !domainMatches.has(row.match));
  domains.sort((left, right) => {
    const leftParts = left.domain.split(".").length;
    const rightParts = right.domain.split(".").length;
    return rightParts - leftParts ||
      (left.match === right.match ? 0 : left.match === "DOMAIN" ? -1 : 1) ||
      left.order - right.order;
  });
  return [...domains, ...other];
};

const overlapWarnings = (rows: Candidate[]) => {
  const suffixes = new Map<string, Candidate[]>();
  for (const row of rows)
    if (row.match === "DOMAIN-SUFFIX")
      suffixes.set(row.domain, [...(suffixes.get(row.domain) || []), row]);
  const result = new Set<string>();
  for (const row of rows) {
    if (!domainMatches.has(row.match)) continue;
    const labels = row.domain.split(".");
    for (let index = row.match === "DOMAIN-SUFFIX" ? 1 : 0; index < labels.length; index += 1) {
      const broader = labels.slice(index).join(".");
      for (const parent of suffixes.get(broader) || []) {
        if (parent === row) continue;
        result.add(`「${row.domain}」被更广的后缀规则「${broader}」包含，请确认优先级`);
      }
    }
  }
  return [...result];
};

export function compileRules(
  master: Rule[],
  overrides: Override[],
  sources: Map<string, Flow[]>,
): Result {
  const conflicts: string[] = [], warnings: string[] = [];
  const groups = new Map<string, Action>();
  const masterById = new Map(master.map((rule) => [rule.id, rule]));
  const overrideById = new Map<string, Override>();
  for (const override of overrides) {
    if (overrideById.has(override.id)) conflicts.push(`用户规则「${override.id}」重复定义`);
    else overrideById.set(override.id, override);
  }

  const child: Candidate[] = [], parent: Candidate[] = [];
  let sequence = 0;
  const add = (
    layer: "child" | "master",
    flows: Flow[],
    action: Action,
    name: string,
  ) => {
    if (!flows.length) return;
    const policy = actionPolicy(action, name, groups, conflicts, warnings);
    if (!policy) return;
    const target = layer === "child" ? child : parent;
    for (const flow of flows)
      target.push({ ...flow, policy, origin: origin(layer, name), layer, order: sequence++ });
  };

  for (const rule of master) {
    const override = overrideById.get(rule.id);
    overrideById.delete(rule.id);
    if (rule.enabled === false || override?.enabled === false) continue;
    const name = override?.name?.trim() || rule.name;
    const inheritedAction = rule.action;
    const effectiveAction = override?.action || inheritedAction;
    const inherited = applyExclusions([
      ...safeFlows(rule.flows, warnings, `管理员规则「${rule.name}」`),
      ...referenceList(rule.refs, sources, warnings, `管理员规则「${rule.name}」`),
    ], new Set([
      ...normalizeExclusions(rule.excluded, warnings, `管理员规则「${rule.name}」`),
      ...normalizeExclusions(override?.excluded || [], warnings, `用户规则「${name}」`),
    ]));
    const additions = [
      ...safeFlows(override?.flows || [], warnings, `用户规则「${name}」`),
      ...referenceList(override?.refs || [], sources, warnings, `用户规则「${name}」`),
    ];
    const nameChangesCustomPolicy = override?.name !== undefined && customActions.has(inheritedAction.type);
    if (override?.action !== undefined || nameChangesCustomPolicy) add("child", [...additions, ...inherited], effectiveAction, name);
    else {
      add("child", additions, inheritedAction, name);
      add("master", inherited, inheritedAction, rule.name);
    }
  }

  for (const override of overrideById.values()) {
    if (override.enabled === false) continue;
    const name = override.name?.trim() || override.id;
    if (!override.action) {
      warnings.push(`用户规则「${name}」没有动作，已忽略`);
      continue;
    }
    const exclusions = normalizeExclusions(override.excluded || [], warnings, `用户规则「${name}」`);
    add("child", applyExclusions([
      ...safeFlows(override.flows || [], warnings, `用户规则「${name}」`),
      ...referenceList(override.refs || [], sources, warnings, `用户规则「${name}」`),
    ], exclusions), override.action, name);
  }

  const dedupe = (input: Candidate[], layer: string) => {
    const seen = new Set<string>();
    return input.filter((row) => {
      const key = rowKey(row);
      if (!seen.has(key)) { seen.add(key); return true; }
      conflicts.push(`${layer}存在重复规则：${row.match},${row.domain}`);
      return false;
    });
  };
  const childRows = dedupe(child, "用户层");
  const childKeys = new Set(childRows.map(rowKey));
  const masterRows = dedupe(parent, "管理员层").filter((row) => !childKeys.has(rowKey(row)));
  const ordered = [...sortLayer(childRows), ...sortLayer(masterRows)];
  warnings.push(...overlapWarnings(ordered));

  return {
    rows: ordered.map(({ layer: _layer, order: _order, ...row }) => row),
    groups: [...groups].map(([name, action]) => ({ name, action })),
    conflicts,
    warnings: [...new Set(warnings)],
  };
}
