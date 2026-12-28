import { Body, Controller, Get, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { RequestWithUser } from './auth.types';
import { JwtGuard } from './jwt.guard';
import { ChangePasswordDto } from './dto/change-password.dto';
import { LoginDto } from './dto/login.dto';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}
  @Get('me') @UseGuards(JwtGuard)
  me(@Req() req: RequestWithUser) {
    const { id, username, role } = req.user!;
    return { id, username, role };
  }
  @Post('login') login(@Body() dto: LoginDto) { return this.auth.login(dto); }

  @Patch('password')
  @UseGuards(JwtGuard)
  changePassword(@Req() req: RequestWithUser, @Body() dto: ChangePasswordDto) {
    return this.auth.changePassword(req.user!.id, dto);
  }
}
