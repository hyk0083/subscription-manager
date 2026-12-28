import { Type } from "class-transformer";
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
  ValidateNested,
} from "class-validator";
import { DeviceClient } from "@prisma/client";

export class DeviceRuleDto {
  @IsString() @MaxLength(253) domain!: string;
  @IsIn(["DOMAIN", "DOMAIN-SUFFIX"])
  match!: "DOMAIN" | "DOMAIN-SUFFIX";
  @IsIn(["DIRECT", "REJECT"]) policy!: "DIRECT" | "REJECT";
}

class AirportGroupDto {
  @IsString() @MinLength(1) @MaxLength(128) airportId!: string;
  @IsString() @MinLength(1) @MaxLength(128) group!: string;
}

class DeviceSourcesDto {
  @IsOptional() @IsBoolean() enableVless?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(32) @ValidateNested({ each: true })
  @Type(() => AirportGroupDto)
  sourceGroups?: AirportGroupDto[];
}

export class CreateDeviceProfileDto extends DeviceSourcesDto {
  @IsOptional() @IsString() @MinLength(1) planId?: string;
  @IsString() userId!: string;
  @IsString() @MinLength(1) @MaxLength(80) name!: string;
  @IsEnum(DeviceClient) client!: DeviceClient;
  @IsString() @MinLength(1) @MaxLength(2_000_000) template!: string;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true })
  @Type(() => DeviceRuleDto)
  rules!: DeviceRuleDto[];
}

export class UpdateDeviceProfileDto extends DeviceSourcesDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(80) name?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(2_000_000) template?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true })
  @Type(() => DeviceRuleDto)
  rules?: DeviceRuleDto[];
}

export class UpdateOwnDeviceRulesDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true })
  @Type(() => DeviceRuleDto)
  rules!: DeviceRuleDto[];
}

export class SaveClientTemplateDto extends DeviceSourcesDto {
  @IsString() @MinLength(1) userId!: string;
  @IsEnum(DeviceClient) client!: DeviceClient;
  @IsString() @MinLength(1) @MaxLength(2_000_000) template!: string;
}
