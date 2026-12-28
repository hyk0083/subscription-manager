import { Body, Controller, Delete, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { EditUserDto, StatusDto } from './dto/edit-user.dto';
import { UserRole } from '@prisma/client';
import { JwtGuard } from '../auth/jwt.guard';
import { Roles } from '../auth/roles.decorator';
import { ChangePasswordDto } from './dto/change-password.dto';
import { CreateUserDto } from './dto/create-user.dto';
import { UsersService } from './users.service';

@Controller('users') @UseGuards(JwtGuard) @Roles(UserRole.ADMIN)
export class UsersController {
  constructor(private readonly users: UsersService) {}
  @Get() list() { return this.users.list(); }
  @Post() create(@Body() dto: CreateUserDto) { return this.users.create(dto); }
  @Patch(':id') edit(@Param('id') id: string, @Body() dto: EditUserDto) { return this.users.edit(id, dto); }
  @Patch(':id/status') status(@Param('id') id: string, @Body() dto: StatusDto) { return this.users.setStatus(id, dto.status); }
  @Patch(':id/password') password(@Param('id') id: string, @Body() dto: ChangePasswordDto) { return this.users.changePassword(id, dto.password); }
  @Delete(':id') remove(@Param('id') id: string) { return this.users.remove(id); }
}
