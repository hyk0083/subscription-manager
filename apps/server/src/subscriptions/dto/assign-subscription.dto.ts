import { ArrayUnique, IsArray, IsOptional, IsString } from "class-validator";

export class AssignSubscriptionDto {
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  userIds?: string[];
}
