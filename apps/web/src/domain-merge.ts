import type { BasePlan, Plan, Workspace } from "./routing-types";
import { applyDomainEdits, domainKey, domainIndex, type DomainLine } from "./domain-rules.ts";

export type DomainEntry = { type: string; domain: string; source: string };
export type DomainTarget = { key: string; label: string; ruleId: string };
export type DomainRow = DomainEntry & {
  status: "新增" | "重复" | "冲突";
  selected: boolean;
  target: string;
  current: string;
  conflictResolved?: boolean;
  before?: DomainLine;
};
export type DomainSession = { plan: Plan; base: BasePlan; rows: DomainRow[]; targets: DomainTarget[] };

const clean = (value: string) => value.trim().toLowerCase().replace(/\.$/, "");
const lineKey = (value: Pick<DomainLine, "type" | "domain">) => domainKey(value.type.toUpperCase(),value.domain);
const targetKey = (ruleId: string) => `rule:${ruleId}`;

const effectiveAction = (base: BasePlan, plan: Plan, ruleId: string) => {
  const parent = base.rules.find((rule) => rule.id === ruleId);
  const child = plan.rules.find((rule) => rule.id === ruleId);
  return child?.action || parent?.action;
};

export function prepareDomains(workspace: Workspace, plan: Plan, entries: DomainEntry[]): DomainSession {
  const base = workspace.bases.find((item) => item.id === plan.baseId);
  if (!base) throw new Error("找不到当前规则继承的基础规则");
  const index = domainIndex(base, plan);
  const targets = index.choices.map((choice) => ({ key: targetKey(choice.id), label: choice.name, ruleId: choice.id }));
  const existing = new Map(index.rows.map((line) => [lineKey(line), line]));
  const aliases = new Map<string, Set<string>>();
  const addAlias = (name: string | undefined, ruleId: string) => {
    const value = name?.trim().toLowerCase();
    if (!value) return;
    const ids = aliases.get(value) || new Set<string>();
    ids.add(ruleId); aliases.set(value, ids);
  };
  for (const choice of index.choices) {
    addAlias(choice.name, choice.id);
    const action = effectiveAction(base, plan, choice.id);
    if (action?.type === "policy") addAlias(action.policy, choice.id);
    if (action?.type === "DIRECT" || action?.type === "REJECT") addAlias(action.type,choice.id);
  }
  const automatic = new Map([...aliases].flatMap(([name, ids]) => ids.size === 1 ? [[name, targetKey([...ids][0])]] : []));
  const rows = entries.map((entry): DomainRow => {
    const normalized = { ...entry, domain: clean(entry.domain), type: entry.type.toUpperCase() };
    const before = existing.get(lineKey(normalized));
    const current = before ? targetKey(before.ruleId) : "";
    const suggested = automatic.get(entry.source.trim().toLowerCase()) || "";
    const same = before && aliases.get(entry.source.trim().toLowerCase())?.has(before.ruleId);
    const status: DomainRow["status"] = !before ? "新增" : same ? "重复" : "冲突";
    return { ...normalized, before, current, target: status === "冲突" ? "" : same ? current : suggested, status, selected: false };
  });
  return { plan, base, rows, targets };
}

const selectedRows = (session: DomainSession) => session.rows.filter((row) => row.selected && row.status !== "重复");
const targetMap = (session: DomainSession) => new Map(session.targets.map((target) => [target.key, target]));

function validate(session: DomainSession) {
  const selected = selectedRows(session), targets = targetMap(session);
  if (!selected.length) throw new Error("请先选择要导入的域名");
  if (selected.some((row) => !targets.has(row.target))) throw new Error("还有域名没有选择引用规则");
  if (selected.some((row) => row.status === "冲突" && !row.conflictResolved))
    throw new Error("请明确确认冲突域名的新引用规则");
  return { selected, targets };
}

export function domainChanges(session: DomainSession) {
  const { selected } = validate(session);
  const labels = new Map(session.targets.map((target) => [target.key, target.label]));
  return selected.filter((row) => row.target !== row.current).map((row) => ({
    domain: row.domain,
    from: labels.get(row.current) || "未收录",
    to: labels.get(row.target) || "未指定",
  }));
}

export function mergedRules(session: DomainSession) {
  const { selected, targets } = validate(session);
  return applyDomainEdits(session.base, session.plan, selected.map((row) => ({
    before: row.before,
    domain: row.domain,
    type: row.type,
    ruleId: targets.get(row.target)!.ruleId,
  })));
}
