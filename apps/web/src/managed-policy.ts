export type ManagedPolicy = {
  id:string; ownerId:string|null; name:string;
  type:"select"|"url-test"|"fallback"|"load-balance"|"smart"|"subnet"|"random";
  members:string[]; refs:string[]; airports:string[]; regions:string[];
  interval:number; tolerance:number;
  via?:string; fail?:"stop"|"backup"|"single"|"reject"; backup?:string;
  wifi?:string; wifiRoute?:string; defaultRoute?:string;
  template?:boolean; usage?:string[];
};
import type {Workspace,Plan,ClientCatalog} from "./routing-types";
export type PolicyProps={
 workspace:Workspace; plan?:Plan; devices:ClientCatalog[]; isAdmin:boolean;
 refresh:()=>Promise<void>;
 savePolicy:(group:ManagedPolicy)=>Promise<void>;
 removePolicy:(group:ManagedPolicy)=>Promise<void>;
};
