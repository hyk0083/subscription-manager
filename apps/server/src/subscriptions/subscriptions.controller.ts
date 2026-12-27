import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { Response, Request } from "express";
import { UserRole } from "@prisma/client";
import { JwtGuard } from "../auth/jwt.guard";
import { Roles } from "../auth/roles.decorator";
import { RequestWithUser } from "../auth/auth.types";
import { AssignSubscriptionDto } from "./dto/assign-subscription.dto";
import { CreateSubscriptionDto } from "./dto/create-subscription.dto";
import { UpdateSubscriptionDto } from "./dto/update-subscription.dto";
import { SetSubscriptionStatusDto } from "./dto/set-subscription-status.dto";
import { SubscriptionsService } from "./subscriptions.service";
import { SubscriptionComposerService } from "./subscription-composer.service";
import { CreateNodePoolSubscriptionDto } from "./dto/create-node-pool-subscription.dto";
import { ImportSubscriptionNodesDto } from "./dto/import-subscription-nodes.dto";
import { UpdateSubscriptionNodeDto } from "./dto/update-subscription-node.dto";
import { ReorderSubscriptionNodesDto } from "./dto/reorder-subscription-nodes.dto";
import { RemoveSubscriptionNodesDto } from "./dto/remove-subscription-nodes.dto";
import { ImportSubscriptionYamlDto } from "./dto/import-subscription-yaml.dto";
import { UpdateRenderConfigDto } from "./dto/update-render-config.dto";
import { UpdateGeneratedConfigDto } from "./dto/update-generated-config.dto";
import { AssignRuleSetsDto } from "./dto/assign-rule-sets.dto";
import { AssignRuleConfigurationDto } from "./dto/assign-rule-configuration.dto";
import { subscriptionDownloadName } from "./subscription-download-name";
import { DeviceProfilesService } from "../device-profiles/device-profiles.service";
import { deviceContentDisposition } from "../device-profiles/device-profile-renderer";

@Controller("subscriptions")
@UseGuards(JwtGuard)
export class SubscriptionsController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly composer: SubscriptionComposerService,
  ) {}
  @Get("mine") mine(@Req() req: RequestWithUser) {
    return this.subscriptions.mine(req.user!.id);
  }
  @Get("activities") activities(@Req() req: RequestWithUser) {
    return this.subscriptions.activities(
      req.user!.id,
      req.user!.role === UserRole.ADMIN,
    );
  }
  @Get("region-distribution") regionDistribution(@Req() req: RequestWithUser) {
    return this.subscriptions.regionDistribution(
      req.user!.id,
      req.user!.role === UserRole.ADMIN,
    );
  }
  @Get() @Roles(UserRole.ADMIN) list() {
    return this.subscriptions.list();
  }
  @Post("node-pool") @Roles(UserRole.ADMIN) createNodePool(
    @Body() dto: CreateNodePoolSubscriptionDto,
  ) {
    return this.composer.create(dto);
  }
  @Get(":id/nodes") @Roles(UserRole.ADMIN) nodes(@Param("id") id: string) {
    return this.composer.get(id);
  }
  @Post(":id/nodes") @Roles(UserRole.ADMIN) addNodes(
    @Param("id") id: string,
    @Body("proxyNodeIds") proxyNodeIds: string[],
  ) {
    return this.composer.add(id, proxyNodeIds || []);
  }
  @Post(":id/nodes/import") @Roles(UserRole.ADMIN) importNodes(
    @Param("id") id: string,
    @Body() dto: ImportSubscriptionNodesDto,
  ) {
    return this.composer.import(id, dto);
  }
  @Post(":id/nodes/import-yaml") @Roles(UserRole.ADMIN) importYaml(
    @Param("id") id: string,
    @Body() dto: ImportSubscriptionYamlDto,
  ) {
    return this.composer.importYaml(id, dto.sourceSubscriptionId);
  }
  @Patch(":id/nodes/order") @Roles(UserRole.ADMIN) reorderNodes(
    @Param("id") id: string,
    @Body() dto: ReorderSubscriptionNodesDto,
  ) {
    return this.composer.reorderNodes(id, dto);
  }
  @Patch(":id/nodes/:nodeId") @Roles(UserRole.ADMIN) updateNode(
    @Param("id") id: string,
    @Param("nodeId") nodeId: string,
    @Body() dto: UpdateSubscriptionNodeDto,
  ) {
    return this.composer.updateNode(id, nodeId, dto);
  }
  @Delete(":id/nodes/:nodeId") @Roles(UserRole.ADMIN) removeNode(
    @Param("id") id: string,
    @Param("nodeId") nodeId: string,
  ) {
    return this.composer.removeNode(id, nodeId);
  }
  @Delete(":id/nodes") @Roles(UserRole.ADMIN) removeNodes(
    @Param("id") id: string,
    @Body() dto: RemoveSubscriptionNodesDto,
  ) {
    return this.composer.removeNodes(id, dto.proxyNodeIds || []);
  }
  @Delete(":id/airports/:airportId") @Roles(UserRole.ADMIN) removeAirport(
    @Param("id") id: string,
    @Param("airportId") airportId: string,
  ) {
    return this.composer.removeAirport(id, airportId);
  }
  @Delete(":id/yaml-sources/:sourceSubscriptionId") @Roles(UserRole.ADMIN) removeYamlSource(
    @Param("id") id: string,
    @Param("sourceSubscriptionId") sourceSubscriptionId: string,
  ) {
    return this.composer.removeYamlSource(id, sourceSubscriptionId);
  }
  @Patch(":id/render-config") @Roles(UserRole.ADMIN) renderConfig(
    @Param("id") id: string,
    @Body() dto: UpdateRenderConfigDto,
  ) {
    return this.composer.renderConfig(id, dto);
  }
  @Get(":id/configuration") @Roles(UserRole.ADMIN) configuration(
    @Param("id") id: string,
  ) {
    return this.composer.configuration(id);
  }
  @Patch(":id/configuration") @Roles(UserRole.ADMIN) updateConfiguration(
    @Param("id") id: string,
    @Body() dto: UpdateGeneratedConfigDto,
  ) {
    return this.composer.updateConfiguration(id, dto);
  }
  @Delete(":id/configuration") @Roles(UserRole.ADMIN) clearConfiguration(
    @Param("id") id: string,
  ) {
    return this.composer.clearGeneratedConfiguration(id);
  }
  @Get(":id/rule-sets") @Roles(UserRole.ADMIN) ruleSets(@Param("id") id: string) {
    return this.composer.ruleSets(id);
  }
  @Get(":id/rule-configuration") @Roles(UserRole.ADMIN) ruleConfiguration(@Param("id") id: string) {
    return this.composer.ruleConfiguration(id);
  }
  @Patch(":id/rule-configuration") @Roles(UserRole.ADMIN) assignRuleConfiguration(
    @Param("id") id: string,
    @Body() dto: AssignRuleConfigurationDto,
  ) {
    return this.composer.assignRuleConfiguration(id, dto.planId, dto.policyGroupIds || []);
  }
  @Patch(":id/rule-sets") @Roles(UserRole.ADMIN) assignRuleSets(
    @Param("id") id: string,
    @Body() dto: AssignRuleSetsDto,
  ) {
    return this.composer.assignRuleSets(id, dto.ruleSetIds || []);
  }
  @Post()
  @Roles(UserRole.ADMIN)
  @UseInterceptors(FileInterceptor("file"))
  create(
    @UploadedFile() file: { buffer: Buffer; originalname: string },
    @Body() dto: CreateSubscriptionDto,
  ) {
    return this.subscriptions.create(file, dto);
  }
  @Patch(":id")
  @Roles(UserRole.ADMIN)
  @UseInterceptors(FileInterceptor("file"))
  update(
    @Param("id") id: string,
    @UploadedFile() file: { buffer: Buffer; originalname: string } | undefined,
    @Body() dto: UpdateSubscriptionDto,
  ) {
    return this.subscriptions.update(id, file, dto);
  }
  @Patch(":id/status") @Roles(UserRole.ADMIN) setStatus(
    @Param("id") id: string,
    @Body() dto: SetSubscriptionStatusDto,
  ) {
    return this.subscriptions.setStatus(id, dto.status);
  }
  @Patch(":id/assign") @Roles(UserRole.ADMIN) assign(
    @Param("id") id: string,
    @Body() dto: AssignSubscriptionDto,
  ) {
    return this.subscriptions.assign(id, dto.userIds || []);
  }
  @Delete(":id") @Roles(UserRole.ADMIN) remove(@Param("id") id: string) {
    return this.subscriptions.remove(id);
  }
}

@Controller("sub")
export class PublicSubscriptionsController {
  constructor(
    private readonly subscriptions: SubscriptionsService,
    private readonly devices: DeviceProfilesService,
  ) {}
  @Get(":identifier/config") async configuration(
    @Param("identifier") identifier: string,
    @Req() req: Request,
    @Res() res: Response,
    @Headers("user-agent") userAgent?: string,
  ) {
    const subscription = await this.subscriptions.publicConfiguration(
      identifier,
      req.ip,
      userAgent,
    );
    res
      .type("application/yaml")
      .set({
        "Cache-Control": "private, no-store",
        "Content-Disposition": subscriptionDownloadName(subscription.name),
        "X-Content-Type-Options": "nosniff",
      })
      .send(subscription.content);
  }
  @Get(":identifier") async get(
    @Param("identifier") identifier: string,
    @Req() req: Request,
    @Res() res: Response,
    @Headers("user-agent") userAgent?: string,
  ) {
    let device: Awaited<ReturnType<DeviceProfilesService["publicFile"]>>;
    if (req.method === "GET" && /^[A-Za-z0-9_-]{43}$/.test(identifier)) {
      let recorded = false;
      const record = (code: number) => {
        if (recorded) return;
        recorded = true;
        void this.devices.recordDownload(identifier, userAgent, code, device)
          .catch(() => console.warn("未能保存设备下载记录"));
      };
      res.once("finish", () => record(res.statusCode));
      res.once("close", () => { if (!res.writableFinished) record(0); });
    }
    device = await this.devices.publicFile(identifier);
    if (device) {
      res
        .type(device.extension === "conf" ? "text/plain; charset=utf-8" : "application/yaml")
        .set({
          "Cache-Control": "private, no-store",
          "Content-Disposition": deviceContentDisposition(
            device.name,
            device.extension,
          ),
          "X-Content-Type-Options": "nosniff",
        })
        .send(device.content);
      return;
    }
    const subscription = await this.subscriptions.publicFile(
      identifier,
      req.ip,
      userAgent,
    );
    res
      .type("application/yaml")
      .set({
        "Cache-Control": "private, no-store",
        "Content-Disposition": subscriptionDownloadName(subscription.name),
        "X-Content-Type-Options": "nosniff",
      })
      .send(subscription.content);
  }
}
