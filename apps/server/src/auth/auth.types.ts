import { UserRole } from '@prisma/client';
import { Request } from 'express';

export interface AuthUser { id: string; username: string; role: UserRole; }
export type RequestWithUser = Request & { user?: AuthUser };
