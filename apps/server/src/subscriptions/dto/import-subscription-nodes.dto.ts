import { IsArray, IsIn, IsOptional, IsString } from "class-validator";
export class ImportSubscriptionNodesDto {
  @IsString() airportId!: string;
  @IsIn(["ALL", "REGIONS", "NODES"]) mode!: "ALL" | "REGIONS" | "NODES";
  @IsOptional() @IsArray() @IsString({ each: true }) regions?: string[];
  @IsOptional() @IsArray() @IsString({ each: true }) proxyNodeIds?: string[];
}
