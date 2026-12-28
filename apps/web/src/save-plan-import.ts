import type {RequestFn, Workspace, Plan, BasePlan, Override, NetworkSettings} from './routing-types';

export const omitResolved=(key:string,value:unknown)=>key==="resolved"?undefined:value;

export function savePlanImport(request:RequestFn, workspace:Workspace, plan:Plan|BasePlan, rules:Override[],
  client:string, settings?:NetworkSettings):Promise<Workspace> {
  return request<Workspace>('/routing/plans/'+encodeURIComponent(plan.id),{
    method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      revision:workspace.revision,name:plan.name,...("baseId" in plan?{baseId:plan.baseId,order:plan.order}:{}),
      fallback:plan.fallback,rules,
      ...(settings!==undefined?{clientSettings:{client,settings}}:{})
    },omitResolved)
  });
}
