import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { JwtGuard } from "../auth/jwt.guard";
import { Roles } from "../auth/roles.decorator";
import { SaveRuleSetDto } from "./dto/rule-set.dto";
import { RuleSetsService } from "./rule-sets.service";
import { Acl4ssrRuleSyncService } from "./acl4ssr-rule-sync.service";

@Controller("rule-sets")
@UseGuards(JwtGuard)
@Roles(UserRole.ADMIN)
export class RuleSetsController {
  constructor(
    private readonly ruleSets: RuleSetsService,
    private readonly acl4ssr: Acl4ssrRuleSyncService,
  ) {}
  @Get() list() { return this.ruleSets.list(); }
  @Post() create(@Body() dto: SaveRuleSetDto) { return this.ruleSets.create(dto); }
  @Post("sync/acl4ssr") syncAcl4ssr() { return this.acl4ssr.sync(); }
  @Get(":id") get(@Param("id") id: string) { return this.ruleSets.get(id); }
  @Patch(":id") update(@Param("id") id: string, @Body() dto: SaveRuleSetDto) { return this.ruleSets.update(id, dto); }
  @Delete(":id") remove(@Param("id") id: string) { return this.ruleSets.remove(id); }
}
