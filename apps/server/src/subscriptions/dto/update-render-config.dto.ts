import { IsIn, IsObject, IsOptional } from "class-validator";
export class UpdateRenderConfigDto {
  @IsOptional() @IsIn(["LEGACY_FILE", "NODE_POOL"]) renderMode?:
    "LEGACY_FILE" | "NODE_POOL";
  @IsOptional() @IsIn(["UNIVERSAL", "CLASH_META", "STASH"]) format?:
    | "UNIVERSAL"
    | "CLASH_META"
    | "STASH";
  @IsOptional() @IsObject() renderConfig?: Record<string, unknown>;
}
