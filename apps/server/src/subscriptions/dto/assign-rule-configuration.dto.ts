import { IsArray, IsOptional, IsString } from "class-validator";

export class AssignRuleConfigurationDto {
  @IsOptional() @IsString() planId?: string;
  @IsArray() @IsString({ each: true }) policyGroupIds!: string[];
}
