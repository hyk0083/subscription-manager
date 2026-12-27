import { DeviceClient } from "@prisma/client";
import { createHash } from "node:crypto";
import { parse, stringify } from "yaml";
import { CompiledRow } from "./routing-compiler";
import { inspectTemplate } from "./routing-format";
import { validateFlow } from "./routing-sources";
import { Action, Flow, Rule } from "./routing-types";

type TemplateInput = { client: DeviceClient; template: string };
type ParsedRow = Flow & { policy: string; raw: string };
const yamlClients = new Set<DeviceClient>([
  DeviceClient.OPENCLASH,
  DeviceClient.CLASH_VERGE,
  DeviceClient.STASH,
  DeviceClient.SHADOWROCKET,
]);
const supported = new Set(["DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD"]);
const localSuffixes = [
  "localhost", "local", "localdomain", "lan", "home.arpa", "internal", "private", "intranet",
  "test", "invalid",
];

const csv = (line: string) => {
  const values: string[] = [];
  let value = "", quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') {
      if (quoted && line[index + 1] === '"') { value += '"'; index += 1; }
      else quoted = !quoted;
    } else if (char === "," && !quoted) {
      values.push(value.trim()); value = "";
    } else value += char;
  }
  if (quoted) return [];
  values.push(value.trim());
  return values;
};

const parsedRow = (raw: string): ParsedRow | undefined => {
  const parts = csv(raw);
  if (parts.length < 3 || !supported.has(parts[0])) return undefined;
  const noResolve = parts[parts.length - 1].toLowerCase() === "no-resolve";
  const policyIndex = noResolve ? parts.length - 2 : parts.length - 1;
  if (policyIndex < 2) return undefined;
  try {
    const flow = validateFlow({
      match: parts[0], domain: parts.slice(1, policyIndex).join(","),
      ...(noResolve ? { noResolve: true } : {}),
    });
    if (!supported.has(flow.match)) return undefined;
    const policy = parts[policyIndex].trim();
    if (!policy || /[\r\n\0]/.test(policy)) return undefined;
    return { ...flow, policy, raw };
  } catch {
    return undefined;
  }
};

const flowKey = (value: Pick<Flow, "match" | "domain">) =>
  `${value.match}|${value.domain}`;
const rowKey = (value: ParsedRow) => `${flowKey(value)}|${value.policy}`;
const isLocal = (domain: string) => localSuffixes.some((suffix) =>
  domain === suffix || domain.endsWith(`.${suffix}`));
const action = (policy: string): Action =>
  policy === "DIRECT" || policy === "REJECT" ? { type: policy } : { type: "policy", policy };
const stableId = (policy: string) =>
  `lifted-${createHash("sha256").update(policy).digest("hex").slice(0, 20)}`;

export function buildLibrary(templates: TemplateInput[], privateDomains:string[] = []): Rule[] {
  if (!Array.isArray(templates) || !templates.length) return [];
  const parsed = templates.map(({ client, template }) => {
    const inspected = inspectTemplate(client, template);
    const policies = new Set(inspected.policies);
    const rows = inspected.rules.flatMap((raw) => {
      const row = parsedRow(raw);
      return row && policies.has(row.policy) && !isLocal(row.domain) && !privateDomains.some(s=>row.domain===s || row.domain.endsWith("."+s)) ? [row] : [];
    });
    const ambiguous = new Set<string>();
    const byFlow = new Map<string, ParsedRow>();
    for (const row of rows) {
      const key = flowKey(row), old = byFlow.get(key);
      if (old && old.policy !== row.policy) ambiguous.add(key);
      else if (!old) byFlow.set(key, row);
    }
    for (const key of ambiguous) byFlow.delete(key);
    return { rows, byFlow };
  });
  const first = parsed[0];
  const common = first.rows.filter(row =>
    first.byFlow.get(flowKey(row))===row &&
    parsed.every((item) => item.byFlow.get(flowKey(row))?.policy === row.policy));

  // A domain belongs to one editable master group. Ambiguous exact/suffix pairs stay in templates.
  const domains = new Map<string, Set<string>>();
  for (const row of common)
    domains.set(row.domain, new Set([...(domains.get(row.domain) || []), rowKey(row)]));
  const clean = common.filter((row) => domains.get(row.domain)?.size === 1);
  const groups = new Map<string, Flow[]>();
  for (const row of clean) {
    const values = groups.get(row.policy) || [];
    values.push({ match: row.match, domain: row.domain, ...(row.noResolve ? { noResolve: true } : {}) });
    groups.set(row.policy, values);
  }
  return [...groups].map(([policy, flows]) => ({
    id: stableId(policy), name: policy, enabled: true, flows, refs: [], excluded: [], action: action(policy),
  }));
}

const baselineRows = (baseline: Rule[]) => baseline.flatMap((rule) => {
  const policy = rule.action.type === "DIRECT" || rule.action.type === "REJECT"
    ? rule.action.type : rule.action.type === "policy" ? rule.action.policy : undefined;
  if (!policy) return [];
  return rule.flows.flatMap((flow) => {
    try { return [{ ...validateFlow(flow), policy }]; } catch { return []; }
  });
});

const removeYaml = (template: string, remove: Set<string>) => {
  const document = parse(template) as Record<string, unknown>;
  if (!document || !Array.isArray(document.rules)) return template;
  const next = document.rules.filter((raw) =>
    typeof raw !== "string" || !parsedRow(raw) || !remove.has(rowKey(parsedRow(raw)!)));
  if (next.length === document.rules.length) return template;
  document.rules = next;
  return stringify(document, { lineWidth: 0 });
};

const removeSurge = (template: string, remove: Set<string>) => {
  const eol = template.includes("\r\n") ? "\r\n" : "\n";
  let section = "", changed = false;
  const lines = template.split(/\r?\n/).filter((line) => {
    const heading = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1];
    if (heading) { section = heading.toLowerCase(); return true; }
    if (section !== "rule") return true;
    const row = parsedRow(line.trim());
    if (!row || !remove.has(rowKey(row))) return true;
    changed = true;
    return false;
  });
  return changed ? lines.join(eol) : template;
};

export function reconcileLibrary(
  client: DeviceClient,
  template: string,
  baseline: Rule[],
  rows: CompiledRow[],
): { template: string; rows: CompiledRow[] } {
  if (!baseline.length) return {template,rows};
  const original = inspectTemplate(client, template).rules.flatMap((raw) => {
    const row = parsedRow(raw);
    return row ? [row] : [];
  });
  const originalKeys = new Set(original.map(rowKey));
  const compiled = new Map(rows.map((row) => [flowKey(row), row]));
  const remove = new Set<string>(), preserved = new Set<string>();
  for (const row of baselineRows(baseline)) {
    const exact = `${flowKey(row)}|${row.policy}`;
    if (!originalKeys.has(exact)) continue;
    const replacement = compiled.get(flowKey(row));
    if (replacement?.policy === row.policy && replacement.origin.startsWith("管理员"))
      preserved.add(flowKey(row));
    else remove.add(exact);
  }
  const nextRows = rows.filter((row) => !preserved.has(flowKey(row)));
  if (!remove.size) return { template, rows: nextRows };
  return {
    template: yamlClients.has(client) ? removeYaml(template, remove) : removeSurge(template, remove),
    rows: nextRows,
  };
}
