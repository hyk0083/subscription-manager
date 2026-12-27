import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse, stringify } from "yaml";
import { mapRuleLine } from "./routing-match";

export type TemplateRouting = {
  policies: string[];
  nodes: string[];
  rules: string[];
  fallback: string;
};

const yamlClients = new Set<DeviceClient>([
  DeviceClient.OPENCLASH,
  DeviceClient.CLASH_VERGE,
  DeviceClient.STASH,
  DeviceClient.SHADOWROCKET,
]);
const controlCharacters = /[\r\n\0]/;
const fallbackRule = /^(?:MATCH|FINAL),(.+)$/i;

function fail(message: string): never {
  throw new BadRequestException(message);
}
const unique = (values: string[]) => [...new Set(values)];
const name = (value: unknown, kind: string) => {
  if (typeof value !== "string" || !value.trim() || controlCharacters.test(value))
    fail(`${kind}名称无效`);
  const stringValue = value as string;
  return stringValue.trim();
};

const yamlDocument = (template: string) => {
  let value: unknown;
  try {
    value = parse(template);
  } catch {
    fail("客户端 YAML 模板无效");
  }
  if (!value || typeof value !== "object") fail("客户端 YAML 模板无效");
  const document = value as Record<string, unknown>;
  if (document.proxies !== undefined && !Array.isArray(document.proxies))
    fail("客户端 YAML 节点格式无效");
  if (document["proxy-groups"] !== undefined && !Array.isArray(document["proxy-groups"]))
    fail("客户端 YAML 策略组格式无效");
  if (!Array.isArray(document.rules)) fail("客户端 YAML 模板缺少规则");
  const rules = document.rules as unknown[];
  if (!rules.every((rule: unknown) => typeof rule === "string"))
    fail("客户端 YAML 规则必须是字符串");
  return document as Record<string, unknown> & {
    proxies?: Array<Record<string, unknown>>;
    "proxy-groups"?: Array<Record<string, unknown>>;
    rules: string[];
  };
};

type SurgeSections = {
  lines: string[];
  proxies: string[];
  groups: string[];
  rules: string[];
  ruleHeading: number;
  ruleEnd: number;
};

const surgeSections = (template: string): SurgeSections => {
  const lines = template.split(/\r?\n/);
  const proxies: string[] = [], groups: string[] = [], rules: string[] = [];
  let section = "", ruleHeading = -1, ruleEnd = lines.length;
  lines.forEach((line, index) => {
    const heading = line.match(/^\s*\[([^\]]+)\]\s*$/)?.[1]?.toLowerCase();
    if (heading) {
      if (section === "rule" && ruleEnd === lines.length) ruleEnd = index;
      section = heading;
      if (heading === "rule") ruleHeading = index;
      return;
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(";")) return;
    if (section === "rule") rules.push(trimmed);
    if ((section === "proxy" || section === "proxy group") && line.includes("=")) {
      const item = name(line.slice(0, line.indexOf("=")), section === "proxy" ? "节点" : "策略");
      (section === "proxy" ? proxies : groups).push(item);
    }
  });
  if (ruleHeading < 0) fail("Surge 模板缺少 [Rule] 段");
  return { lines, proxies: unique(proxies), groups: unique(groups), rules, ruleHeading, ruleEnd };
};

const fallbackFrom = (rules: string[]) => {
  for (let index = rules.length - 1; index >= 0; index -= 1) {
    const match = rules[index].match(fallbackRule);
    if (match) return match[1].trim();
  }
  return "";
};

export const inspectTemplate = (client: DeviceClient, template: string): TemplateRouting => {
  if (!template.trim()) fail("客户端模板不能为空");
  if (yamlClients.has(client)) {
    const document = yamlDocument(template);
    const nodes = (document.proxies || []).map((proxy) => name(proxy?.name, "节点"));
    const groups = (document["proxy-groups"] || []).map((group) => name(group?.name, "策略"));
    return {
      policies: unique(["DIRECT", "REJECT", ...groups]),
      nodes: unique(nodes),
      rules: [...document.rules],
      fallback: fallbackFrom(document.rules),
    };
  }
  const sections = surgeSections(template);
  return {
    policies: unique(["DIRECT", "REJECT", ...sections.groups]),
    nodes: sections.proxies,
    rules: sections.rules,
    fallback: fallbackFrom(sections.rules),
  };
};

const validateRouting = (routing: TemplateRouting, lines: string[], fallback: string | null) => {
  if (!Array.isArray(lines)) fail("编译规则必须是列表");
  const targets = new Set([...routing.policies, ...routing.nodes]);
  const checked = lines.map((line) => {
    if (typeof line !== "string" || !line.trim() || controlCharacters.test(line) || line.length > 4096)
      fail("编译规则格式无效");
    const value = line.trim();
    const parts = value.split(",");
    if (parts.length < 2 || fallbackRule.test(value)) fail("编译规则不能包含兜底规则");
    const suffix = parts[parts.length - 1].trim().toLowerCase();
    const policyIndex = suffix === "no-resolve" ? parts.length - 2 : parts.length - 1;
    const policy = parts[policyIndex]?.replace(/\s+#!(?:MACOS|IOS|TVOS)-ONLY\s*$/i, "").trim();
    if (policyIndex < 1 || !policy || !targets.has(policy))
      fail("编译规则引用了不存在的策略");
    return value;
  });
  const nextFallback = fallback === null ? null : name(fallback, "默认策略");
  if (nextFallback !== null && !targets.has(nextFallback)) fail("默认策略不存在于客户端模板");
  return { lines: checked, fallback: nextFallback };
};

const replaceFallback = (rules: string[], fallback: string, type: "MATCH" | "FINAL") => {
  let found = -1;
  for (let index = rules.length - 1; index >= 0; index -= 1) {
    if (fallbackRule.test(rules[index])) { found = index; break; }
  }
  const output = [...rules];
  if (found < 0) output.push(`${type},${fallback}`);
  else {
    const ruleType = output[found].split(",", 1)[0].toUpperCase();
    output.splice(found, 1);
    output.push(`${ruleType},${fallback}`);
  }
  return output;
};

const managedHeader = (url: string) => {
  if (controlCharacters.test(url)) fail("托管配置地址无效");
  const parsed = (() => {
    try { return new URL(url); } catch { return fail("托管配置地址无效"); }
  })();
  if (!["http:", "https:"].includes(parsed.protocol)) fail("托管配置地址无效");
  return `#!MANAGED-CONFIG ${url} interval=86400 strict=false`;
};

export const renderRouting = (
  client: DeviceClient,
  template: string,
  inputLines: string[],
  inputFallback: string | null,
  managedUrl?: string,
) => {
  const routing = inspectTemplate(client, template);
  const next = validateRouting(routing, inputLines.map(line => mapRuleLine(client, line)), inputFallback);
  if (yamlClients.has(client)) {
    if (!next.lines.length && next.fallback === null) return template;
    if (next.fallback === null) {
      const block = template.match(/^(rules:\s*(?:#.*)?$)\r?\n([ \t]*)-/m);
      if (block) {
        const eol = template.includes("\r\n") ? "\r\n" : "\n";
        const inserted = next.lines.map((line) => `${block[2]}- ${JSON.stringify(line)}`).join(eol);
        const offset = block.index! + block[1].length;
        return template.slice(0, offset) + eol + inserted + template.slice(offset);
      }
    }
    const document = yamlDocument(template);
    const original = next.fallback === null
      ? document.rules
      : replaceFallback(document.rules, next.fallback, "MATCH");
    document.rules = [...next.lines, ...original];
    return stringify(document, { lineWidth: 0 });
  }

  const sections = surgeSections(template);
  let output = template;
  if (next.lines.length || next.fallback !== null) {
    const eol = template.includes("\r\n") ? "\r\n" : "\n";
    const original = sections.lines.slice(sections.ruleHeading + 1, sections.ruleEnd);
    if (next.fallback !== null) {
      let found = -1;
      for (let index = original.length - 1; index >= 0; index -= 1) {
        if (fallbackRule.test(original[index].trim())) { found = index; break; }
      }
      if (found < 0) original.push(`FINAL,${next.fallback}`);
      else {
        const indent = original[found].match(/^\s*/)?.[0] || "";
        const type = original[found].trim().split(",", 1)[0].toUpperCase();
        original.splice(found, 1);
        original.push(`${indent}${type},${next.fallback}`);
      }
    }
    const replacement = ["[Rule]", ...next.lines, ...original].join(eol);
    output = [...sections.lines.slice(0, sections.ruleHeading), replacement,
      ...sections.lines.slice(sections.ruleEnd)].join(eol);
  }
  if (managedUrl) {
    const header = managedHeader(managedUrl);
    output = /^#!MANAGED-CONFIG .*$/m.test(output)
      ? output.replace(/^#!MANAGED-CONFIG .*$/m, header)
      : `${header}\n${output}`;
  }
  return output;
};
