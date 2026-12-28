import { IsString, MinLength } from 'class-validator';
import { RoleDto } from './edit-user.dto';
export class CreateUserDto extends RoleDto { @IsString() username!: string; @IsString() @MinLength(6) password!: string; }
