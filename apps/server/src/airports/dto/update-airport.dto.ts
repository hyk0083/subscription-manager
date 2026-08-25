import { IsIn, IsOptional, IsString, IsUrl, MaxLength } from "class-validator";
export class UpdateAirportDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;
  @IsOptional()
  @IsUrl({
    require_tld: false,
    protocols: ["http", "https"],
    require_protocol: true,
  })
  subscribeUrl?: string;
  @IsOptional() @IsString() @MaxLength(500) remark?: string;
  @IsOptional() @IsIn(["ACTIVE", "DISABLED"]) status?: "ACTIVE" | "DISABLED";
  @IsOptional() @IsIn([0, 15, 30, 60, 360, 720, 1440]) syncIntervalMinutes?: number;
}
