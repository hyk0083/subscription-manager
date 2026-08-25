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
import { ProxyNodeSourceType, ProxyNodeStatus, UserRole } from "@prisma/client";
import { JwtGuard } from "../auth/jwt.guard";
import { Roles } from "../auth/roles.decorator";
import { CreateProxyNodeDto } from "./dto/create-proxy-node.dto";
import { BulkDeleteProxyNodesDto } from "./dto/bulk-delete-proxy-nodes.dto";
import { UpdateProxyNodeDto } from "./dto/update-proxy-node.dto";
import { ProxyNodesService } from "./proxy-nodes.service";

@Controller("proxy-nodes")
@UseGuards(JwtGuard)
@Roles(UserRole.ADMIN)
export class ProxyNodesController {
  constructor(private readonly nodes: ProxyNodesService) {}
  @Get() list(
    @Query()
    query: {
      airportId?: string;
      sourceType?: ProxyNodeSourceType;
      region?: string;
      protocol?: string;
      status?: ProxyNodeStatus;
      search?: string;
      page?: number;
      pageSize?: number;
    },
  ) {
    return this.nodes.list({
      ...query,
      page: query.page ? Number(query.page) : undefined,
      pageSize: query.pageSize ? Number(query.pageSize) : undefined,
    });
  }
  @Post() create(@Body() dto: CreateProxyNodeDto) {
    return this.nodes.createManual(dto);
  }
  @Post("bulk-delete") removeMany(@Body() dto: BulkDeleteProxyNodesDto) {
    return this.nodes.removeMany(dto.ids);
  }
  @Get("filter-options") options() {
    return this.nodes.filterOptions();
  }
  @Get(":id") detail(@Param("id") id: string) {
    return this.nodes.detail(id);
  }
  @Patch(":id") update(
    @Param("id") id: string,
    @Body() dto: UpdateProxyNodeDto,
  ) {
    return this.nodes.update(id, dto);
  }
  @Delete(":id") remove(@Param("id") id: string) {
    return this.nodes.remove(id);
  }
}
