import { DeviceProfile } from "@prisma/client";
import { inspectTemplate } from "./routing-format";
import { describeGroups } from "./routing-metadata";
import { RoutingService } from "./routing.service";

export type ImpactedRule = { domain: string; match: string; policy: string };

type Dependency = { name: string; targets: string[] };

const dependencies = (compiled: Awaited<ReturnType<RoutingService["current"]>>) => {
  const managed: Dependency[] = (compiled.catalog || []).map((group) => ({
    name: group.name,
    targets: [
      ...group.members,
      ...group.refs,
      ...group.airports,
      ...(group.via ? [group.via] : []),
      ...(group.backup ? [group.backup] : []),
      ...(group.wifiRoute ? [group.wifiRoute] : []),
      ...(group.defaultRoute ? [group.defaultRoute] : []),
    ],
  }));
  const generated: Dependency[] = compiled.groups.map((group) => ({
    name: group.name,
    targets: [
      ...(group.action.members || []),
      ...(group.action.airports || []),
      ...(group.action.policy ? [group.action.policy] : []),
    ],
  }));
  return [...managed, ...generated];
};

const affectedPolicies = (
  templateGroups: Record<string, { members: string[] }>,
  compiled: Awaited<ReturnType<RoutingService["current"]>>,
  affected: string[],
  missing: string[],
) => {
  const result = new Set([...affected, ...missing]);
  const graph: Dependency[] = [
    ...Object.entries(templateGroups).map(([name, group]) => ({ name, targets: group.members })),
    ...dependencies(compiled),
  ];
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of graph) {
      if (result.has(group.name) || !group.targets.some((target) => result.has(target))) continue;
      result.add(group.name);
      changed = true;
    }
  }
  return result;
};

const originalRule = (line: string): ImpactedRule | undefined => {
  const parts = line.split(",").map((part) => part.trim());
  if (parts.length < 2) return undefined;
  const match = parts.shift()!.toUpperCase();
  if (match === "MATCH" || match === "FINAL") return undefined;
  if (parts.at(-1)?.toLowerCase() === "no-resolve") parts.pop();
  const policy = parts.pop()?.replace(/\s+#!(?:MACOS|IOS|TVOS)-ONLY\s*$/i, "").trim();
  const domain = parts.join(",").trim();
  return policy && domain ? { match, domain, policy } : undefined;
};

/**
 * Finds effective managed rules and original template rules whose destination
 * is an affected node/group, including all parent policy groups.
 */
export async function ruleImpact(
  routing: RoutingService,
  profile: DeviceProfile,
  template: string,
  affected: string[],
  missing: string[],
  reportGroup?: (group: {name:string;missing:string[]})=>void,
): Promise<ImpactedRule[]> {
  const compiled = await routing.current(profile);
  const inspected = inspectTemplate(profile.client, template);
  const metadata = describeGroups(profile.client, template, inspected.nodes, profile.sourceGroups);
  const policies = affectedPolicies(metadata.groupInfo, compiled, affected, missing);
  for(const group of dependencies(compiled)){
    if(policies.has(group.name)) reportGroup?.({name:group.name,missing:group.targets.filter(t=>policies.has(t))});
  }
  const effective = compiled.rows
    .filter((row) => policies.has(row.policy))
    .map(({ match, domain, policy }) => ({ match, domain, policy }));
  const original = inspected.rules
    .map(originalRule)
    .filter((rule): rule is ImpactedRule => Boolean(rule && policies.has(rule.policy)));
  const seen = new Set<string>();
  return [...effective, ...original].filter((rule) => {
    const key = `${rule.match}\0${rule.domain}\0${rule.policy}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
