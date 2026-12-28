import { Body, Controller, Delete, Get, Param, Post, Put, Query, Req, UseGuards } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { JwtGuard } from '../auth/jwt.guard';
import { RequestWithUser } from '../auth/auth.types';
import { Roles } from '../auth/roles.decorator';
import { RoutingService } from './routing.service';

@Controller('routing')
@UseGuards(JwtGuard)
export class RoutingController {
  constructor(private readonly routing: RoutingService) {}
  @Get() get(@Req() req: RequestWithUser) { return this.routing.workspace(req.user!); }
  @Get('sources/:id') sources(@Param('id') id: string) { return this.routing.source(id); }
  @Get('preview/:id') preview(@Req() req: RequestWithUser,@Param('id') id:string) {
    return this.routing.preview(req.user!,id);
  }
  @Get('history') history(@Req() req: RequestWithUser,@Query('planId') id?:string) {
    return this.routing.history(req.user!,id || 'master');
  }
  @Post('restore') restore(@Req() req: RequestWithUser,@Body() body:any) {
    return this.routing.save(req.user!,body?.planId || 'master',body,true);
  }
  @Put('common') @Roles(UserRole.ADMIN)
  common(@Req() req: RequestWithUser,@Body() body:any) { return this.routing.save(req.user!,'master',body); }
  @Put('policies') savePolicy(@Req() req:RequestWithUser,@Body() body:any){
    return this.routing.changePolicy(req.user!,body);
  }
  @Delete('policies') removePolicy(@Req() req:RequestWithUser,@Body() body:any){
    return this.routing.changePolicy(req.user!,body,true);
  }
  @Post('bases') @Roles(UserRole.ADMIN)
  createBase(@Req() req: RequestWithUser, @Body() body:any) {
    return this.routing.createBase(req.user!,body);
  }
  @Delete('bases/:id') @Roles(UserRole.ADMIN)
  removeBase(@Req() req: RequestWithUser, @Param('id') id:string, @Body() body:any) {
    return this.routing.removeBase(req.user!,id,body);
  }
  @Post('plans') create(@Req() req: RequestWithUser,@Body() body:any) { return this.routing.create(req.user!,body); }
  @Delete('plans/:id') removePlan(@Req() req: RequestWithUser,@Param('id') id:string,@Body() body:any) {
    return this.routing.removePlan(req.user!,id,body);
  }
  @Put('plans/:id') change(@Req() req: RequestWithUser,@Param('id') id:string,@Body() body:any) {
    return this.routing.save(req.user!,id,body);
  }
  @Post('plans/:id/generate') generate(@Req() req: RequestWithUser,@Param('id') id:string,@Body() body:any) {
    return this.routing.generate(req.user!,id,body);
  }
}
