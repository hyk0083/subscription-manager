import { PrismaClient, UserRole } from '@prisma/client';
import * as bcrypt from 'bcryptjs';

const prisma = new PrismaClient();
async function main() {
  const username = process.env.ADMIN_USERNAME ?? 'admin';
  const password = process.env.ADMIN_PASSWORD ?? 'admin123456';
  await prisma.user.upsert({ where: { username }, update: {}, create: { username, passwordHash: await bcrypt.hash(password, 12), role: UserRole.ADMIN } });
  console.log(`Admin ready: ${username}`);
}
main().finally(() => prisma.$disconnect());
