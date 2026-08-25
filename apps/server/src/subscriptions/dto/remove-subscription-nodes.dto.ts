import { IsArray, IsString } from "class-validator";

export class RemoveSubscriptionNodesDto {
  @IsArray() @IsString({ each: true }) proxyNodeIds!: string[];
}
