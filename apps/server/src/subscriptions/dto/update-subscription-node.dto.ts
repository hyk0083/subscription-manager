import { IsBoolean, IsInt, IsOptional, Min } from "class-validator";
export class UpdateSubscriptionNodeDto {
  @IsOptional() @IsInt() @Min(0) sortOrder?: number;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
