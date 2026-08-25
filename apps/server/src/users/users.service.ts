import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { UserStatus } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../prisma.service';
import { CreateUserDto } from './dto/create-user.dto';

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}
  async list() { return this.prisma.user.findMany({ select: { id: true, username: true, role: true, status: true, createdAt: true, lastLoginAt: true }, orderBy: { createdAt: 'desc' } }); }
  async create(dto: CreateUserDto) {
    const exists = await this.prisma.user.findUnique({ where: { username: dto.username } });
    if (exists) throw new ConflictException('用户名已存在');
    return this.prisma.user.create({ data: { username: dto.username, passwordHash: await bcrypt.hash(dto.password, 12) }, select: { id: true, username: true, role: true, status: true, createdAt: true } });
  }
  async setStatus(id: string, status: UserStatus) {
    try { return await this.prisma.user.update({ where: { id }, data: { status }, select: { id: true, username: true, role: true, status: true } }); } catch { throw new NotFoundException('用户不存在'); }
  }
  async changePassword(id: string, password: string) {
    try { return await this.prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(password, 12) }, select: { id: true, username: true } }); } catch { throw new NotFoundException('用户不存在'); }
  }
  async remove(id: string) { try { await this.prisma.user.delete({ where: { id } }); return { success: true }; } catch { throw new NotFoundException('用户不存在'); } }
}
