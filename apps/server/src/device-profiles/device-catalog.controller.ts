import { Controller, Get, Req, UseGuards } from "@nestjs/common";
import { RequestWithUser } from "../auth/auth.types";
import { JwtGuard } from "../auth/jwt.guard";
import { DeviceCatalogService } from "./device-catalog.service";

@Controller("airports")
@UseGuards(JwtGuard)
export class DeviceCatalogController {
  constructor(private readonly catalog: DeviceCatalogService) {}
  @Get("mine") mine(@Req() req: RequestWithUser) {
    return this.catalog.airportsForUser(req.user!.id);
  }
}
