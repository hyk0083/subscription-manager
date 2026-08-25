import { IsBoolean, IsIn, IsOptional, IsString } from "class-validator";

export class UpdateProxyNodeDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() country?: string;
  @IsOptional() @IsIn(["ACTIVE", "DISABLED", "UNKNOWN"]) status?:
    "ACTIVE" | "DISABLED" | "UNKNOWN";
  @IsOptional() @IsBoolean() enabled?: boolean;
}
