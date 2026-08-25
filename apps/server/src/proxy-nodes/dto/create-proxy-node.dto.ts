import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  Min,
} from "class-validator";

export class CreateProxyNodeDto {
  @IsString() name!: string;
  @IsIn(["ss", "vmess", "vless", "trojan"]) protocol!:
    "ss" | "vmess" | "vless" | "trojan";
  @IsString() server!: string;
  @IsInt() @Min(1) @Max(65535) port!: number;
  @IsOptional() @IsString() region?: string;
  @IsOptional() @IsString() country?: string;
  @IsObject() config!: Record<string, unknown>;
}
