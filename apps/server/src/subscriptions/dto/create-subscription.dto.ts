import { IsOptional, IsString, Matches } from "class-validator";
export class CreateSubscriptionDto {
  @IsOptional() @IsString() name?: string;
  @IsOptional()
  @IsString()
  @Matches(/^$|^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/, {
    message: "自定义订阅地址只能使用字母、数字、- 或 _",
  })
  customSlug?: string;
  @IsOptional() @IsString() userId?: string;
}
