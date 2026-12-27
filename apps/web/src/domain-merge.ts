import type { Action, Flow, Link, Override, Plan, Rule, Workspace } from "./routing-types";

export type DomainEntry = { type: string; domain: string; source: string };
export type DomainTarget = { key: string; label: string; kind: "节点组" | "指定节点" | "内置策略"; action: Action; ruleId?: string };
export type DomainRow = DomainEntry & {
  status: "新增" | "重复" | "冲突";
  selected: boolean;
  target: string;
  current: string;
  currentRuleId?: string;
  conflictResolved?: boolean;
};
export type DomainSession = {
  plan: Plan;
  base: Rule[];
  rows: DomainRow[];
  targets: DomainTarget[];
};

const clean = (value: string) => value.trim().toLowerCase().replace(/\.$/, "");
const flowKey = (flow: Pick<Flow, "match" | "domain">) => `${flow.match}:${clean(flow.domain)}`;
const actionKey = (action?: Action) => JSON.stringify(action || null);
const excludedFlow = (excluded: string[], flow: Flow) => {
  const domain = clean(flow.domain);
  return excluded.some((value) => {
    const normalized = value.trim().toLowerCase();
    return normalized === domain || normalized === `${flow.match.toLowerCase()}|${domain}`;
  });
};
const effectiveRule = (base: Rule | undefined, override: Override): Rule => {
  const excluded = [...(base?.excluded || []), ...(override.excluded || [])];
  const additions = (override.flows || []).map((flow) => ({ ...flow }));
  const inherited = (base?.flows || []).filter((flow) => !excludedFlow(excluded, flow)).map((flow) => ({ ...flow }));
  const seen = new Set<string>();
  return {
    id: override.id,
    name: override.name ?? base?.name ?? "未命名节点组",
    enabled: override.enabled ?? base?.enabled ?? true,
    flows: [...additions, ...inherited].filter((flow) => !seen.has(flowKey(flow)) && Boolean(seen.add(flowKey(flow)))),
    refs: [...(override.refs || []), ...(base?.refs || [])],
    excluded,
    action: override.action ?? base?.action ?? { type: "DIRECT" },
  };
};

export const effectiveRules = (plan: Plan, base: Rule[]) => {
  const child = new Map(plan.rules.map((rule) => [rule.id, rule]));
  const result = base.map((rule) => effectiveRule(rule, child.get(rule.id) || { id: rule.id }));
  for (const rule of plan.rules) if (!base.some((item) => item.id === rule.id)) result.push(effectiveRule(undefined, rule));
  return result.filter((rule) => rule.enabled);
};

const common = (devices: Link[], key: "nodes" | "policies") => {
  if (!devices.length) return [];
  return devices.slice(1).reduce((values, device) => values.filter((value) => device[key].includes(value)), [...devices[0][key]]);
};

export function prepareDomains(workspace: Workspace, plan: Plan, entries: DomainEntry[]): DomainSession {
  const base = workspace.bases.find((item) => item.id === plan.baseId)?.rules || [];
  const rules = effectiveRules(plan, base);
  const assigned = workspace.devices.filter((device) => device.planId === plan.id);
  const devices = assigned.length ? assigned : workspace.devices.filter((device) => device.username === plan.username && device.enabled);
  const policies = new Set(common(devices, "policies"));
  const managed = (workspace.managed || []).filter(g=>!g.ownerId || g.ownerId===plan.userId);
  for(const group of managed)policies.add(group.name);
  const nodes = common(devices, "nodes");
  const targets: DomainTarget[] = [
    { key: "DIRECT", label: "直接连接", kind: "内置策略", action: { type: "DIRECT" } },
    { key: "REJECT", label: "拦截请求", kind: "内置策略", action: { type: "REJECT" } },
  ];
  const singleNodeRules = new Map<string, string>();
  for (const rule of rules) {
    if (["DIRECT", "REJECT"].includes(rule.action.type)) continue;
    if (rule.action.type === "policy" && rule.action.policy && !policies.has(rule.action.policy)) continue;
    targets.push({ key: `rule:${rule.id}`, label: rule.name, kind: "节点组", action: rule.action, ruleId: rule.id });
    if (rule.action.type === "select" && rule.action.members?.length === 1 && !rule.action.airports?.length && !rule.action.regions?.length && !rule.action.excludedMembers?.length) singleNodeRules.set(rule.action.members[0], rule.id);
  }
  for (const type of ["DIRECT", "REJECT"] as const) {
    const reusable = rules.find((rule) => rule.action.type === type);
    if (reusable) targets.find((target) => target.key === type)!.ruleId = reusable.id;
  }
  for (const node of nodes) targets.push({ key: `node:${node}`, label: node, kind: "指定节点", action: { type: "select", members: [node] }, ruleId: singleNodeRules.get(node) });

  for (const name of policies) {
    if (["DIRECT","REJECT"].includes(name)) continue;
    const present=rules.find(r=>r.action.type==="policy" && r.action.policy===name);
    if(present) continue;
    const personal=managed.find(g=>g.name===name)?.ownerId;
    targets.push({key:"policy:"+name,label:(personal?"我的组 · ":"公共组 · ")+name,kind:"节点组",action:{type:"policy",policy:name}});
  }
  const labelTargets = new Map<string, string>([["direct", "DIRECT"], ["reject", "REJECT"]]);
  for (const target of targets) if (!labelTargets.has(target.label.toLowerCase())) labelTargets.set(target.label.toLowerCase(), target.key);
  for (const rule of rules) if (rule.action.type === "policy" && rule.action.policy && policies.has(rule.action.policy) && !labelTargets.has(rule.action.policy.toLowerCase()))
    labelTargets.set(rule.action.policy.toLowerCase(), `rule:${rule.id}`);
  for(const target of targets)if(target.key.startsWith("policy:") && target.action.policy && !labelTargets.has(target.action.policy.toLowerCase()))
    labelTargets.set(target.action.policy.toLowerCase(),target.key);
  const existing = new Map<string, { key: string; action: Action; ruleId: string }>();
  for (const rule of rules) {
    const key = ["DIRECT", "REJECT"].includes(rule.action.type) ? rule.action.type : `rule:${rule.id}`;
    for (const flow of rule.flows.filter((item) => ["DOMAIN", "DOMAIN-SUFFIX"].includes(item.match))) existing.set(flowKey(flow), { key, action: rule.action, ruleId: rule.id });
  }
  const rows = entries.map((entry) => {
    const normalized = { ...entry, domain: clean(entry.domain), type: entry.type.toUpperCase() };
    const current = existing.get(flowKey({ match: normalized.type, domain: normalized.domain }));
    const target = labelTargets.get(entry.source.trim().toLowerCase()) || "";
    const same = current && targets.find((item) => item.key === target)?.action;
    const status: DomainRow["status"] = !current ? "新增" : same && actionKey(same) === actionKey(current.action) ? "重复" : "冲突";
    return { ...normalized, current: current?.key || "", currentRuleId: current?.ruleId, target: status === "冲突" ? "" : target, status, selected: false };
  });
  return { plan, base, rows, targets };
}

const selectedRows = (session: DomainSession) => session.rows.filter((row) => row.selected && row.status !== "重复");
const targetMap = (session: DomainSession) => new Map(session.targets.map((target) => [target.key, target]));

function validate(session: DomainSession) {
  const selected = selectedRows(session), targets = targetMap(session);
  if (!selected.length) throw new Error("请先选择要导入的规则");
  if (selected.some((row) => !targets.has(row.target))) throw new Error("还有规则没有指定导入目标");
  if (selected.some((row) => row.status === "冲突" && !row.conflictResolved)) throw new Error("请明确确认冲突规则的新处理方式");
  return { selected, targets };
}

export function domainChanges(session: DomainSession) {
  const { selected, targets } = validate(session);
  const labels = new Map(session.targets.map((target) => [target.key, target.label]));
  return selected.filter((row) => row.target !== row.current).map((row) => ({
    domain: row.domain,
    from: labels.get(row.current) || "未收录",
    to: labels.get(row.target) || row.target,
    fixed: targets.get(row.target)?.kind === "指定节点",
  }));
}

export function mergedRules(session: DomainSession): Override[] {
  const { selected, targets } = validate(session);
  const baseMap = new Map(session.base.map((rule) => [rule.id, rule]));
  const output: Override[] = session.plan.rules.map((rule) => ({ ...rule, flows: rule.flows ? rule.flows.map((flow) => ({ ...flow })) : undefined, excluded: rule.excluded ? [...rule.excluded] : undefined }));
  const byId = new Map(output.map((rule) => [rule.id, rule]));
  const ensure = (id: string): Override => {
    let override = byId.get(id);
    if (!override) { override = { id }; output.push(override); byId.set(id, override); }
    if (!override.flows) override.flows = [];
    return override;
  };
  const imported = new Map<string, Override>();
  const ensureTarget = (key: string): Override => {
    const target = targets.get(key)!;
    if (target.ruleId) return ensure(target.ruleId);
    let rule = imported.get(key);
    if (!rule) {
      const bytes = new Uint32Array(2);
      globalThis.crypto?.getRandomValues?.(bytes);
      const suffix = bytes.some(Boolean) ? [...bytes].map((value) => value.toString(36)).join("") : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
      const id = `import-${suffix}`;
      rule = { id, name: target.kind === "指定节点" ? `固定 · ${target.label}` : `导入 · ${target.label}`, enabled: true, flows: [], refs: [], excluded: [], action: target.action };
      imported.set(key, rule); output.push(rule);
    }
    return rule;
  };
  for (const row of selected) {
    if (row.current === row.target) continue;
    const key = flowKey({ match: row.type, domain: row.domain });
    if (row.currentRuleId && row.current !== row.target) {
      const previous = ensure(row.currentRuleId);
      const localIndex = (previous.flows || []).findIndex((flow) => flowKey(flow) === key);
      if (localIndex >= 0) previous.flows!.splice(localIndex, 1);
      else if (baseMap.has(row.currentRuleId)) {
        const exclusion = `${row.type}|${row.domain}`;
        previous.excluded = [...new Set([...(previous.excluded || []), exclusion])];
      }
    }
    const target = ensureTarget(row.target);
    target.flows = (target.flows || []).filter((flow) => flowKey(flow) !== key);
    target.flows.push({ match: row.type, domain: row.domain });
  }
  return output.filter((override) => baseMap.has(override.id) || Boolean(override.flows?.length || override.refs?.length));
}
