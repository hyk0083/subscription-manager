import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { EditUserDto } from './dto/edit-user.dto';
import { Prisma, UserRole, UserStatus } from '@prisma/client';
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
    return this.prisma.user.create({ data: { username: dto.username, role: dto.role ?? UserRole.USER, passwordHash: await bcrypt.hash(dto.password, 12) }, select: { id: true, username: true, role: true, status: true, createdAt: true } });
  }
  private async modify(id: string, changes: Pick<Prisma.UserUncheckedUpdateInput, 'status' | 'role' | 'passwordHash'> | null) {
    return this.prisma.$transaction(async tx => {
      const current = await tx.user.findUnique({ where: { id }, select: { role: true, status: true } });
      if (!current) throw new NotFoundException('用户不存在');
      if (current.role === UserRole.ADMIN && current.status === UserStatus.ACTIVE &&
          (!changes || changes.role === UserRole.USER || changes.status === UserStatus.DISABLED)) {
        const others = await tx.user.count({
          where: { role: UserRole.ADMIN, status: UserStatus.ACTIVE, id: { not: id } },
        });
        if (!others) throw new ConflictException('请至少保留一位已启用的管理员');
      }
      const select = { id: true, username: true, role: true, status: true };
      return changes ? tx.user.update({ where: { id }, data: changes, select })
        : tx.user.delete({ where: { id }, select });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  }

  async edit(id: string, dto: EditUserDto) {
    return this.modify(id, {
      ...(dto.role !== undefined ? { role: dto.role } : {}),
      ...(dto.password !== undefined ? { passwordHash: await bcrypt.hash(dto.password, 12) } : {}),
    });
  }
  setStatus(id: string, status: UserStatus) {
    return this.modify(id, { status });
  }
  changePassword(id: string, password: string) {
    return this.edit(id, { password });
  }
  async remove(id: string) {
    await this.modify(id, null);
    return { success: true };
  }
}
