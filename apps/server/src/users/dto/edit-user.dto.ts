import { UserRole, UserStatus } from '@prisma/client';
import { IsEnum, IsString, MinLength, ValidateIf } from 'class-validator';

export class RoleDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(UserRole)
  role?: UserRole;
}

export class EditUserDto extends RoleDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsString() @MinLength(6)
  password?: string;
}

export class StatusDto {
  @IsEnum(UserStatus)
  status!: UserStatus;
}
