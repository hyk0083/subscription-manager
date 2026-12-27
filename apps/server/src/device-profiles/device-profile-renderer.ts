import { BadRequestException } from "@nestjs/common";
import { DeviceClient } from "@prisma/client";
import { parse } from "yaml";
import { DeviceRule } from "./device-profile.types";

const domainPattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export const normalizeDeviceRules = (rules: unknown): DeviceRule[] => {
  if (!Array.isArray(rules)) throw new BadRequestException("设备规则必须是数组");
  const normalized = rules.map((rule) => ({
    domain: String(rule?.domain || "").trim().toLowerCase().replace(/\.$/, ""),
    match: rule?.match,
    policy: rule?.policy,
  }));
  for (const rule of normalized) {
    if (!domainPattern.test(rule.domain))
      throw new BadRequestException(`域名规则无效：${rule.domain || "空值"}`);
    if (!(["DOMAIN", "DOMAIN-SUFFIX"] as string[]).includes(rule.match))
      throw new BadRequestException("规则匹配类型无效");
    if (!(["DIRECT", "REJECT"] as string[]).includes(rule.policy))
      throw new BadRequestException("规则策略无效");
  }
  return normalized.filter(
    (rule, index) =>
      normalized.findIndex(
        (candidate) =>
          candidate.domain === rule.domain &&
          candidate.match === rule.match &&
          candidate.policy === rule.policy,
      ) === index,
  );
};

const yamlClients = new Set<DeviceClient>([
  DeviceClient.OPENCLASH,
  DeviceClient.CLASH_VERGE,
  DeviceClient.STASH,
  DeviceClient.SHADOWROCKET,
]);

export const validateDeviceTemplate = (client: DeviceClient, template: string) => {
  if (!template.trim()) throw new BadRequestException("客户端模板不能为空");
  if (yamlClients.has(client)) {
    let parsed: unknown;
    try {
      parsed = parse(template);
    } catch {
      throw new BadRequestException("客户端 YAML 模板无效");
    }
    if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as { rules?: unknown }).rules))
      throw new BadRequestException("客户端 YAML 模板必须包含顶层 rules 数组");
    if (!/^rules:\s*(?:#.*)?$/m.test(template))
      throw new BadRequestException("客户端 YAML 模板的 rules 必须使用块列表格式");
  } else if (!/^\[Rule\]\s*$/im.test(template)) {
    throw new BadRequestException("Surge 模板必须包含 [Rule] 段");
  }
};

export const renderDeviceTemplate = (
  client: DeviceClient,
  template: string,
  inputRules: unknown,
  managedUrl?: string,
) => {
  const rules = normalizeDeviceRules(inputRules).map(
    (rule) => `${rule.match},${rule.domain},${rule.policy}`,
  );
  let rendered = template;
  if (yamlClients.has(client)) {
    if (rules.length) {
      const listIndent = template.match(/^rules:\s*(?:#.*)?$\r?\n([ \t]*)-/m)?.[1] || "";
      rendered = template.replace(
        /^(rules:\s*(?:#.*)?$)/m,
        `$1\n${rules.map((rule) => `${listIndent}- ${rule}`).join("\n")}`,
      );
    }
  } else {
    if (rules.length)
      rendered = template.replace(
        /^(\[Rule\]\s*$)/im,
        `$1\n${rules.join("\n")}`,
      );
    if (managedUrl) {
      const managed = `#!MANAGED-CONFIG ${managedUrl} interval=86400 strict=false`;
      rendered = /^#!MANAGED-CONFIG .*$/m.test(rendered)
        ? rendered.replace(/^#!MANAGED-CONFIG .*$/m, managed)
        : `${managed}\n${rendered}`;
    }
  }
  return rendered;
};

export const deviceExtension = (client: DeviceClient) =>
  client === DeviceClient.SURGE_MAC || client === DeviceClient.SURGE_IOS
    ? "conf"
    : "yaml";

export const deviceContentDisposition = (name: string, extension: string) => {
  const clean =
    name
      .trim()
      .replace(/[\\/:*?"<>|\u0000-\u001F]+\s*/g, "-")
      .replace(/-+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 120) || "device";
  const filename = `${clean}.${extension}`;
  return /^[\x20-\x7E]+$/.test(filename)
    ? `inline; filename="${filename}"`
    : `inline; filename="device.${extension}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
};
