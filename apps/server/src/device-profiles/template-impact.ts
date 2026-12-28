import { DeviceClient } from "@prisma/client";
import { parse } from "yaml";
import { eligibleAirportNodeNames } from "./replace-airport";

export type TemplateImpact = {
  removed: string[];
  added: string[];
  groups: Array<{ name: string; missing: string[]; atRisk?: boolean }>;
};

const surgeClients = new Set<DeviceClient>([DeviceClient.SURGE_MAC, DeviceClient.SURGE_IOS]);
const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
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
  values.push(value.trim()); return values;
};

const affectedGroups = (
  groups: Array<{ name: string; members: string[] }>, source: string, removed: string[], sourceSize:number,
) => {
  const affected: Array<{ name: string; missing: string[]; atRisk?: boolean }> = [];
  const names = new Set<string>();
  for (const group of groups) {
    if (group.name === source) continue;
    const missing = group.members.filter((member) => removed.includes(member));
    if (missing.length) { affected.push({ name: group.name, missing, ...(missing.length === group.members.length && missing.length < sourceSize ? {atRisk:true} : {}) }); names.add(group.name); }
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const group of groups) {
      if (group.name === source || names.has(group.name)) continue;
      const missing = group.members.filter((member) => names.has(member));
      if (missing.length) {
        affected.push({ name: group.name, missing }); names.add(group.name); changed = true;
      }
    }
  }
  return affected;
};

export function templateImpact(
  client: DeviceClient, template: string, groupName: string,
  nodes: Record<string, unknown>[], enableVless = client === DeviceClient.SURGE_MAC,
): TemplateImpact {
  const next = eligibleAirportNodeNames(client, nodes, enableVless);
  let old: string[] = [], groups: Array<{ name: string; members: string[] }> = [];
  if (!surgeClients.has(client)) {
    const doc = parse(template) as Record<string, unknown>;
    groups = ((doc?.["proxy-groups"] || []) as Array<Record<string, unknown>>).map((group) => ({
      name: text(group.name), members: Array.isArray(group.proxies) ? group.proxies.map(text) : [],
    }));
    old = groups.find((group) => group.name === groupName)?.members || [];
  } else {
    const proxyNames = new Set<string>(), rawGroups: Array<{ name: string; values: string[] }> = [];
    let section = "";
    for (const line of template.split(/\r?\n/)) {
      const heading = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1];
      if (heading) { section = heading.toLowerCase(); continue; }
      const separator = line.indexOf("=");
      if (separator < 1) continue;
      const name = csv(line.slice(0, separator).trim())[0];
      if (section === "proxy") proxyNames.add(name);
      if (section === "proxy group") rawGroups.push({ name, values: csv(line.slice(separator + 1)) });
    }
    const groupNames = new Set(rawGroups.map((group) => group.name));
    groups = rawGroups.map((group) => ({
      name: group.name,
      members: group.values.slice(1).filter((member) => proxyNames.has(member) || groupNames.has(member) || !member.includes("=")),
    }));
    old = groups.find((group) => group.name === groupName)?.members || [];
  }
  const removed = old.filter((name) => !next.includes(name));
  const added = next.filter((name) => !old.includes(name));
  return { removed, added, groups: affectedGroups(groups, groupName, removed, old.length) };
}
