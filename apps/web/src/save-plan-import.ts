import type {RequestFn, Workspace, Plan, Override, NetworkSettings} from './routing-types';

export function savePlanImport(request:RequestFn, workspace:Workspace, plan:Plan, rules:Override[],
  client:string, settings?:NetworkSettings):Promise<Workspace> {
  return request<Workspace>('/routing/plans/'+encodeURIComponent(plan.id),{
    method:'PUT',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({
      revision:workspace.revision,name:plan.name,baseId:plan.baseId,order:plan.order,
      fallback:plan.fallback,rules,
      ...(settings!==undefined?{clientSettings:{client,settings}}:{})
    })
  });
}
