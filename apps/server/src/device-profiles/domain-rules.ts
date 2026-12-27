import { ForbiddenException } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { AuthUser } from "../auth/auth.types";
import { PrismaService } from "../prisma.service";
import { normalizeDeviceRules } from "./device-profile-renderer";

const personalKey = (userId: string) => "user:" + userId;

export async function readRuleLists(db: PrismaService, userId: string) {
  const personal = personalKey(userId);
  const rows = await db.domainRuleList.findMany({ where: { scope: { in: ["common", personal] } } });
  const get = (scope: string) => normalizeDeviceRules(rows.find(r => r.scope === scope)?.rules ?? []);
  return { common: get("common"), personal: get(personal) };
}

export async function extraRules(db: PrismaService, userId: string) {
  const { common, personal } = await readRuleLists(db, userId);
  return [...personal, ...common];
}

export async function saveRules(db: PrismaService, actor: AuthUser, target: string, input: unknown) {
  if (target !== "personal" && !(target === "common" && actor.role === UserRole.ADMIN))
    throw new ForbiddenException("只有管理员可以修改公共域名规则");
  const scope = target === "common" ? "common" : personalKey(actor.id);
  const rules = normalizeDeviceRules(input);
  await db.domainRuleList.upsert({ where: { scope }, update: { rules }, create: { scope, rules } });
  return readRuleLists(db, actor.id);
}
