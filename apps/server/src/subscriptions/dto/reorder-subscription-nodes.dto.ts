import { ArrayUnique, IsArray, IsBoolean, IsOptional, IsString } from "class-validator";

export class ReorderSubscriptionNodesDto {
  @IsOptional() @IsArray() @ArrayUnique() @IsString({ each: true }) proxyNodeIds?: string[];
  @IsOptional() @IsBoolean() restoreDefault?: boolean;
}
