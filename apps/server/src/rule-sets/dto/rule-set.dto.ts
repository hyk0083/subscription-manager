import { Type } from "class-transformer";
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from "class-validator";

const groupTypes = ["select", "url-test", "fallback", "load-balance", "direct", "reject"] as const;
const flowTypes = [
  "DOMAIN",
  "DOMAIN-SUFFIX",
  "DOMAIN-KEYWORD",
  "IP-CIDR",
  "IP-CIDR6",
  "GEOIP",
  "GEOSITE",
  "PROCESS-NAME",
] as const;
const ruleSetKinds = ["PLAN", "POLICY_GROUP"] as const;

export class TrafficRuleDto {
  @IsIn(flowTypes) type!: (typeof flowTypes)[number];
  @IsString() @MaxLength(512) value!: string;
  @IsOptional() @IsBoolean() noResolve?: boolean;
  @IsOptional() @IsIn(["system"]) dnsResolver?: "system";
  @IsOptional() @IsBoolean() enabled?: boolean;
}

export class PolicyGroupDto {
  @IsOptional() @IsString() id?: string;
  @IsOptional() @IsString() sourcePolicyGroupId?: string | null;
  @IsString() @MaxLength(80) name!: string;
  @IsIn(groupTypes) type!: (typeof groupTypes)[number];
  @IsOptional() @IsArray() @IsString({ each: true }) nodeIds?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) regions?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) protocols?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) groupRefs?: string[];
  @IsOptional() @IsBoolean() isFinal?: boolean;
  @IsOptional() @IsString() @MaxLength(300) testUrl?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(60) interval?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) tolerance?: number;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsArray() @ValidateNested({ each: true }) @Type(() => TrafficRuleDto)
  flows!: TrafficRuleDto[];
}

export class SaveRuleSetDto {
  @IsString() @MaxLength(80) name!: string;
  @IsOptional() @IsString() @MaxLength(300) description?: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
  @IsOptional() @IsIn(ruleSetKinds) kind?: (typeof ruleSetKinds)[number];
  @IsArray() @ValidateNested({ each: true }) @Type(() => PolicyGroupDto)
  groups!: PolicyGroupDto[];
}
