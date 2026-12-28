import { NodeChangesController } from "./device-profiles/node-changes";
import { RoutingService } from "./device-profiles/routing.service";
import { RoutingController } from "./device-profiles/routing.controller";
import { DeviceSyncService } from "./device-profiles/device-sync.service";
import { Module } from "@nestjs/common";
import { JwtModule } from "@nestjs/jwt";
import { PrismaService } from "./prisma.service";
import { AuthController } from "./auth/auth.controller";
import { AuthService } from "./auth/auth.service";
import { JwtGuard } from "./auth/jwt.guard";
import { UsersController } from "./users/users.controller";
import { UsersService } from "./users/users.service";
import {
  SubscriptionsController,
  PublicSubscriptionsController,
} from "./subscriptions/subscriptions.controller";
import { SubscriptionsService } from "./subscriptions/subscriptions.service";
import { AirportsController } from "./airports/airports.controller";
import { AirportsService } from "./airports/airports.service";
import { AirportSyncScheduler } from "./airports/airport-sync.scheduler";
import { ProxyNodesController } from "./proxy-nodes/proxy-nodes.controller";
import { ProxyNodesService } from "./proxy-nodes/proxy-nodes.service";
import { NodeParserService } from "./proxy-nodes/node-parser.service";
import { OutboundRequestService } from "./security/outbound-request.service";
import { SecretCryptoService } from "./security/secret-crypto.service";
import { SubscriptionComposerService } from "./subscriptions/subscription-composer.service";
import { SubscriptionRendererService } from "./subscription-renderer/subscription-renderer.service";
import { RuleSetsController } from "./rule-sets/rule-sets.controller";
import { RuleSetsService } from "./rule-sets/rule-sets.service";
import { Acl4ssrRuleSyncService } from "./rule-sets/acl4ssr-rule-sync.service";
import { HealthController } from "./health.controller";
import { DeviceProfilesController } from "./device-profiles/device-profiles.controller";
import { DeviceProfilesService } from "./device-profiles/device-profiles.service";
import { DeviceCatalogController } from "./device-profiles/device-catalog.controller";
import { DeviceCatalogService } from "./device-profiles/device-catalog.service";

@Module({
  imports: [
    JwtModule.register({
      secret: process.env.JWT_SECRET ?? "dev-only-secret",
      signOptions: { expiresIn: "7d" },
    }),
  ],
  controllers: [
    HealthController,
    AuthController,
    UsersController,
    SubscriptionsController,
    PublicSubscriptionsController,
    DeviceCatalogController,
    AirportsController,
    ProxyNodesController,
    RuleSetsController,
    RoutingController,
    NodeChangesController,
    DeviceProfilesController,
  ],
  providers: [
    PrismaService,
    AuthService,
    JwtGuard,
    UsersService,
    SubscriptionsService,
    SubscriptionComposerService,
    SubscriptionRendererService,
    RuleSetsService,
    Acl4ssrRuleSyncService,
    AirportsService,
    AirportSyncScheduler,
    ProxyNodesService,
    NodeParserService,
    OutboundRequestService,
    SecretCryptoService,
    DeviceProfilesService,
    RoutingService,
    DeviceSyncService,
    DeviceCatalogService,
  ],
})
export class AppModule {}
