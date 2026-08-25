import { IsObject } from "class-validator";

export class UpdateGeneratedConfigDto {
  @IsObject()
  config!: Record<string, unknown>;
}
