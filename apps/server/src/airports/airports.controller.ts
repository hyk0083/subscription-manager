import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from "@nestjs/common";
import { ProxyNodeStatus, UserRole } from "@prisma/client";
import { JwtGuard } from "../auth/jwt.guard";
import { Roles } from "../auth/roles.decorator";
import { AirportsService } from "./airports.service";
import { CreateAirportDto } from "./dto/create-airport.dto";
import { UpdateAirportDto } from "./dto/update-airport.dto";

@Controller("airports")
@UseGuards(JwtGuard)
@Roles(UserRole.ADMIN)
export class AirportsController {
  constructor(private readonly airports: AirportsService) {}
  @Get() list() {
    return this.airports.list();
  }
  @Post() create(@Body() dto: CreateAirportDto) {
    return this.airports.create(dto);
  }
  @Get(":id") detail(@Param("id") id: string) {
    return this.airports.detail(id);
  }
  @Patch(":id") update(@Param("id") id: string, @Body() dto: UpdateAirportDto) {
    return this.airports.update(id, dto);
  }
  @Delete(":id") remove(@Param("id") id: string) {
    return this.airports.softDelete(id);
  }
  @Post(":id/sync") sync(@Param("id") id: string) {
    return this.airports.sync(id);
  }
  @Get(":id/sync-logs") logs(@Param("id") id: string) {
    return this.airports.logs(id);
  }
  @Get(":id/nodes") nodes(
    @Param("id") id: string,
    @Query()
    query: {
      page?: number;
      pageSize?: number;
      search?: string;
      region?: string;
      protocol?: string;
      status?: ProxyNodeStatus;
    },
  ) {
    return this.airports.nodesForAirport(id, {
      ...query,
      page: query.page ? Number(query.page) : undefined,
      pageSize: query.pageSize ? Number(query.pageSize) : undefined,
    });
  }
}
