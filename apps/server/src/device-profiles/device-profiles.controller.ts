import { Body, Controller, Get, Param, Patch, Post, Put, Req, UseGuards } from "@nestjs/common";
import { UserRole } from "@prisma/client";
import { RequestWithUser } from "../auth/auth.types";
import { JwtGuard } from "../auth/jwt.guard";
import { Roles } from "../auth/roles.decorator";
import {
  CreateDeviceProfileDto, SaveClientTemplateDto,
  UpdateDeviceProfileDto,
} from "./dto/device-profile.dto";
import { DeviceProfilesService } from "./device-profiles.service";

@Controller("devices")
@UseGuards(JwtGuard)
export class DeviceProfilesController {
  constructor(private readonly devices: DeviceProfilesService) {}

  @Get()
  list(@Req() req: RequestWithUser) {
    return this.devices.list(req.user!);
  }

  @Get("templates") @Roles(UserRole.ADMIN)
  templates() { return this.devices.templates(); }

  @Put("templates") @Roles(UserRole.ADMIN)
  saveTemplate(@Body() dto:SaveClientTemplateDto) { return this.devices.saveTemplate(dto); }

  @Get(":id/usage")
  usage(@Param("id") id: string, @Req() req: RequestWithUser) {
    return this.devices.usage(id, req.user!);
  }

  @Post()
  @Roles(UserRole.ADMIN)
  create(@Body() dto: CreateDeviceProfileDto) {
    return this.devices.create(dto);
  }

  @Patch(":id")
  update(
    @Param("id") id: string,
    @Body() dto: UpdateDeviceProfileDto,
    @Req() req: RequestWithUser,
  ) {
    return this.devices.update(id, dto, req.user!);
  }

  @Post(":id/rotate")
  rotate(@Param("id") id: string, @Req() req: RequestWithUser) {
    return this.devices.rotate(id, req.user!);
  }
}
