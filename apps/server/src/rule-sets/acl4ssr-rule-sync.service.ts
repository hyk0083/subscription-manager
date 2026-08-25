import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { Prisma, RuleSetKind } from "@prisma/client";
import { PrismaService } from "../prisma.service";
import { OutboundRequestService } from "../security/outbound-request.service";

type Flow = { type: string; value: string; noResolve: boolean };
type ParsedGroup = {
  name: string;
  type: string;
  groupRefs: string[];
  regions: string[];
  testUrl?: string;
  interval?: number;
  tolerance?: number;
  isFinal: boolean;
  sources: string[];
  inlineFlows: Flow[];
};
type Profile = { name: string; description: string; configPath: string };

const RAW_BASE = "https://raw.githubusercontent.com/ACL4SSR/ACL4SSR/master/";
const PROVIDER = "ACL4SSR";
const FULL_PROFILE_NAME = "ACL4SSR 全分组";
const SYNC_INTERVAL_MS = 24 * 60 * 60 * 1000;
const supportedTypes = new Set(["DOMAIN", "DOMAIN-SUFFIX", "DOMAIN-KEYWORD", "IP-CIDR", "IP-CIDR6", "GEOIP", "GEOSITE", "PROCESS-NAME"]);
const profiles: Profile[] = [
  { name: "ACL4SSR 默认", description: "去广告、自动测速，含国外媒体、电报、微软和苹果分流。", configPath: "Clash/config/ACL4SSR_Online.ini" },
  { name: "ACL4SSR 全分组", description: "最完整的分组：流媒体、AI、游戏、音乐，并按节点名分出地区组。", configPath: "Clash/config/ACL4SSR_Online_Full.ini" },
  { name: "ACL4SSR 精简", description: "只保留节点选择、自动选择、直连与拦截，策略组最少。", configPath: "Clash/config/ACL4SSR_Online_Mini.ini" },
];
const regionPatterns: Array<[string, RegExp]> = [
  ["香港", /香港|港|HK|Hong Kong|HongKong|hongkong/i], ["台湾", /台湾|台灣|台|新北|彰化|TW|Taiwan/i],
  ["新加坡", /新加坡|坡|狮城|SG|Singapore/i], ["日本", /日本|川日|东京|大阪|泉日|埼玉|沪日|深日|JP|Japan/i],
  ["美国", /美国|美|波特兰|达拉斯|俄勒冈|凤凰城|费利蒙|硅谷|拉斯维加斯|洛杉矶|圣何塞|圣克拉拉|西雅图|芝加哥|US|United States/i],
  ["韩国", /韩国|韓國|首尔|KR|Korea|KOR/i],
];

@Injectable()
export class Acl4ssrRuleSyncService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(Acl4ssrRuleSyncService.name);
  private timer?: NodeJS.Timeout;
  private syncing = false;
  constructor(private readonly prisma: PrismaService, private readonly outbound: OutboundRequestService) {}

  async onModuleInit() {
    await this.ensureProfiles();
    this.timer = setInterval(() => void this.sync(), SYNC_INTERVAL_MS);
    void this.sync();
  }
  onModuleDestroy() { if (this.timer) clearInterval(this.timer); }

  async sync() {
    if (this.syncing) return { updated: 0, failed: 0, message: "ACL4SSR 同步正在进行中" };
    this.syncing = true;
    let updated = 0;
    const failures: Array<{ name: string; error: string }> = [];
    try {
      await this.ensureProfiles();
      for (const profile of profiles) {
        try { await this.syncProfile(profile); updated += 1; }
        catch (error) {
          const message = error instanceof Error ? error.message : "未知错误";
          this.logger.warn(`同步「${profile.name}」失败：${message}`);
          failures.push({ name: profile.name, error: message });
          await this.prisma.ruleSet.updateMany({ where: { name: profile.name, syncProvider: PROVIDER }, data: { lastSyncError: message } });
        }
      }
      return { updated, failed: failures.length, failures };
    } finally { this.syncing = false; }
  }

  private async ensureProfiles() {
    // The older implementation exposed individual service fragments. Their
    // rule data is now represented faithfully by the three upstream profiles.
    await this.prisma.ruleSet.deleteMany({ where: { syncProvider: PROVIDER, name: { startsWith: "ACL4SSR 同步 ·" } } });
    for (const profile of profiles) {
      await this.prisma.ruleSet.upsert({
        where: { name: profile.name },
        update: { kind: RuleSetKind.PLAN, syncProvider: PROVIDER, syncSources: [`${RAW_BASE}${profile.configPath}`], description: profile.description },
        create: { name: profile.name, description: profile.description, enabled: true, kind: RuleSetKind.PLAN, syncProvider: PROVIDER, syncSources: [`${RAW_BASE}${profile.configPath}`] },
      });
    }
  }

  private async syncProfile(profile: Profile) {
    const config = (await this.outbound.get(`${RAW_BASE}${profile.configPath}`)).body.toString("utf8");
    const groups = this.parseConfig(config);
    if (!groups.length) throw new Error("未解析到 ACL4SSR 策略分组");
    const hydrated = await Promise.all(groups.map(async (group) => ({ ...group, flows: [...group.inlineFlows, ...(await this.fetchFlows(group.sources))] })));
    const row = await this.prisma.ruleSet.findUnique({ where: { name: profile.name }, select: { id: true } });
    if (!row) throw new Error("同步方案不存在");
    const syncedAt = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.policyGroup.deleteMany({ where: { ruleSetId: row.id } });
      await tx.ruleSet.update({ where: { id: row.id }, data: { description: profile.description, syncProvider: PROVIDER, syncSources: [`${RAW_BASE}${profile.configPath}`], lastSyncedAt: syncedAt, lastSyncError: null } });
      for (const [sortOrder, group] of hydrated.entries()) {
        const created = await tx.policyGroup.create({ data: {
          ruleSetId: row.id, name: group.name, type: this.normalizeGroupType(group.type), groupRefs: group.groupRefs,
          regions: group.regions, isFinal: group.isFinal, testUrl: group.testUrl || null, interval: group.interval, tolerance: group.tolerance, sortOrder,
        } });
        for (let start = 0; start < group.flows.length; start += 500) {
          await tx.trafficRule.createMany({ data: group.flows.slice(start, start + 500).map((flow, index) => ({ policyGroupId: created.id, type: flow.type, value: flow.value, noResolve: flow.noResolve, sortOrder: start + index })) });
        }
      }
      if (profile.name === FULL_PROFILE_NAME)
        await this.syncFullProfilePolicyGroupLibrary(tx, profile, hydrated, syncedAt);
    });
  }

  /**
   * ACL4SSR's Full profile is also exposed as individual reusable policy
   * groups. Each item keeps a stable PolicyGroup id so subscriptions that
   * append it continue to receive upstream updates after a sync.
   */
  private async syncFullProfilePolicyGroupLibrary(
    tx: Prisma.TransactionClient,
    profile: Profile,
    groups: Array<ParsedGroup & { flows: Flow[] }>,
    syncedAt: Date,
  ) {
    const sourceUrl = `${RAW_BASE}${profile.configPath}`;
    const names = groups.map((group) => group.name);
    for (const [sortOrder, group] of groups.entries()) {
      const name = group.name;
      const existingRuleSet = await tx.ruleSet.findFirst({
        where: {
          kind: RuleSetKind.POLICY_GROUP,
          syncProvider: PROVIDER,
          name: { in: [name, `${FULL_PROFILE_NAME} · ${name}`] },
        },
        select: { id: true },
      });
      const ruleSetData = {
        name,
        description: `来自 ${FULL_PROFILE_NAME} 的「${group.name}」策略组。`,
        enabled: true,
        kind: RuleSetKind.POLICY_GROUP,
        syncProvider: PROVIDER,
        syncSources: [sourceUrl],
        lastSyncedAt: syncedAt,
        lastSyncError: null,
      };
      // Rename older prefixed records in place so appended subscriptions keep
      // their stable PolicyGroup foreign key after the display-name cleanup.
      const ruleSet = existingRuleSet
        ? await tx.ruleSet.update({ where: { id: existingRuleSet.id }, data: ruleSetData })
        : await tx.ruleSet.create({
          data: ruleSetData,
        });
      const existing = await tx.policyGroup.findFirst({
        where: { ruleSetId: ruleSet.id },
        select: { id: true },
      });
      const data = {
        name: group.name,
        type: this.normalizeGroupType(group.type),
        groupRefs: group.groupRefs,
        regions: group.regions,
        isFinal: group.isFinal,
        testUrl: group.testUrl || null,
        interval: group.interval || null,
        tolerance: group.tolerance || null,
        sortOrder,
      };
      const policyGroup = existing
        ? await tx.policyGroup.update({ where: { id: existing.id }, data })
        : await tx.policyGroup.create({ data: { ...data, ruleSetId: ruleSet.id } });
      await tx.trafficRule.deleteMany({ where: { policyGroupId: policyGroup.id } });
      for (let start = 0; start < group.flows.length; start += 500) {
        await tx.trafficRule.createMany({
          data: group.flows.slice(start, start + 500).map((flow, index) => ({
            policyGroupId: policyGroup.id,
            type: flow.type,
            value: flow.value,
            noResolve: flow.noResolve,
            sortOrder: start + index,
          })),
        });
      }
    }
    await tx.ruleSet.deleteMany({
      where: {
        kind: RuleSetKind.POLICY_GROUP,
        syncProvider: PROVIDER,
        name: { notIn: names },
      },
    });
  }

  private parseConfig(config: string): ParsedGroup[] {
    const sources = new Map<string, string[]>();
    const inlineFlows = new Map<string, Flow[]>();
    const groupLines: string[] = [];
    for (const raw of config.split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith("#") || line.startsWith(";")) continue;
      if (line.startsWith("ruleset=")) {
        const content = line.slice("ruleset=".length);
        const comma = content.indexOf(",");
        if (comma < 1) continue;
        const group = content.slice(0, comma).trim();
        const resource = content.slice(comma + 1).trim();
        if (resource.startsWith("[]")) {
          const parsed = this.parseRule(resource.slice(2));
          if (parsed) inlineFlows.set(group, [...(inlineFlows.get(group) || []), parsed]);
        } else if (resource.startsWith(RAW_BASE)) {
          sources.set(group, [...(sources.get(group) || []), resource]);
        }
      } else if (line.startsWith("custom_proxy_group=")) groupLines.push(line.slice("custom_proxy_group=".length));
    }
    return groupLines.map((line) => {
      const parts = line.split("`");
      const [name = "", type = "select", ...members] = parts;
      const groupRefs: string[] = [];
      const regions: string[] = [];
      let testUrl: string | undefined;
      let interval: number | undefined;
      let tolerance: number | undefined;
      for (const member of members) {
        const item = member.trim();
        if (!item) continue;
        if (item.startsWith("[]")) {
          const ref = item.slice(2);
          if (ref && ref !== "DIRECT" && ref !== "REJECT") groupRefs.push(ref);
          else if (ref) groupRefs.push(ref);
        } else if (/^https?:\/\//.test(item)) testUrl = item;
        else if (/^\d+,,?\d*$/.test(item)) {
          const [nextInterval, , nextTolerance] = item.split(",");
          interval = Number(nextInterval) || undefined; tolerance = Number(nextTolerance) || undefined;
        } else {
          for (const [region, pattern] of regionPatterns) if (pattern.test(item)) regions.push(region);
        }
      }
      return {
        name: name.trim(), type: type.trim(), groupRefs: [...new Set(groupRefs)], regions: [...new Set(regions)], testUrl, interval, tolerance,
        isFinal: name.includes("漏网之鱼"), sources: sources.get(name.trim()) || [], inlineFlows: inlineFlows.get(name.trim()) || [],
      };
    }).filter((group) => group.name);
  }

  private normalizeGroupType(type: string) {
    return ["select", "url-test", "fallback", "load-balance"].includes(type) ? type : "select";
  }
  private parseRule(text: string): Flow | null {
    const [type, value, ...flags] = text.split(",").map((part) => part.trim());
    return supportedTypes.has(type) && value ? { type, value, noResolve: flags.includes("no-resolve") } : null;
  }
  private async fetchFlows(urls: string[]) {
    const contents = await Promise.all(urls.map(async (url) => (await this.outbound.get(url)).body.toString("utf8")));
    const flows: Flow[] = [];
    const seen = new Set<string>();
    for (const content of contents) for (const raw of content.split(/\r?\n/)) {
      const flow = this.parseRule(raw.trim());
      if (!flow) continue;
      const key = `${flow.type}|${flow.value}|${flow.noResolve}`;
      if (!seen.has(key)) { seen.add(key); flows.push(flow); }
    }
    return flows;
  }
}
