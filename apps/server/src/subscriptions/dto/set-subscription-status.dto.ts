import { SubscriptionStatus } from "@prisma/client";
import { IsEnum } from "class-validator";

export class SetSubscriptionStatusDto {
  @IsEnum(SubscriptionStatus) status!: SubscriptionStatus;
}
