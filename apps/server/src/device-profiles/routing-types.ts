export type Flow = {match:string; domain:string; noResolve?:boolean};
export type Source = {id:string;name:string;provider:string;count:number;updatedAt:string};
export type Reference = {id?:string;sourceId:string;mode:"dynamic"|"static";excluded:string[];count?:number;name?:string;snapshot?:Flow[]};
export type Action = {type:"DIRECT"|"REJECT"|"policy"|"select"|"url-test"|"fallback"|"load-balance";policy?:string;members?:string[];excludedMembers?:string[];regions?:string[];airports?:string[];interval?:number;tolerance?:number};
export type Rule = {id:string;name:string;enabled:boolean;flows:Flow[];refs:Reference[];excluded:string[];action:Action};
export type Override = {id:string;name?:string;enabled?:boolean;flows?:Flow[];refs?:Reference[];excluded?:string[];action?:Action};
