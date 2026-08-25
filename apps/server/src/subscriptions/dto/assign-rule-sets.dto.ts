import { IsArray, IsString } from "class-validator";

export class AssignRuleSetsDto {
  @IsArray() @IsString({ each: true }) ruleSetIds!: string[];
}
