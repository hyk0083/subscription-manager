import { IsString } from "class-validator";

export class ImportSubscriptionYamlDto {
  @IsString() sourceSubscriptionId!: string;
}
