import {checkTemplateGraph,neededPolicies} from "./policy-catalog";
import {ManagedPolicy} from "./managed-policy";
const g:ManagedPolicy={id:"x",name:"A",ownerId:null,type:"select",members:["exit"],refs:[],airports:[],regions:[],interval:300,tolerance:100};
it("resolves transitive dependencies without unrelated groups",()=>{
 const parent={...g,id:"y",name:"B",refs:["A"]};
 expect(neededPolicies([parent,g,{...g,id:"z",name:"C"}],new Set(["B"]),[])).toEqual([g,parent]);
});
it("blocks template cycles and overlapping dynamic chain exits",()=>{
 expect(()=>checkTemplateGraph([{...g,refs:["T"]}],{T:{members:["A"]}},[])).toThrow(/循环/);
 expect(()=>checkTemplateGraph([{...g,via:"T",regions:["JP"]}],{T:{members:["X"]}},[{name:"X",region:"JP"}])).toThrow(/相同节点/);
});
