import {it} from "node:test";
import assert from "node:assert/strict";
import {domainIndex,applyDomainEdits} from "./domain-rules.ts";
import type {BasePlan,Plan,Rule} from "./routing-types";
const make=(id:string):Rule=>({id,name:id,enabled:true,action:{type:"policy",policy:"Group-"+id},flows:[],refs:[],excluded:[]});
const base:BasePlan={id:"base",name:"base",fallback:null,rules:[{...make("a"),flows:[{match:"DOMAIN",domain:"a.example"},{match:"DOMAIN-SUFFIX",domain:"a.example"}]},make("b")]};
const plan:Plan={id:"p",name:"p",baseId:"base",userId:"u",username:"Harry",rules:[]};
it("changes only a typed inherited match and keeps the destination policy inherited",()=>{
 const before=domainIndex(base,plan).rows.find(r=>r.type==="DOMAIN")!;
 const rules=applyDomainEdits(base,plan,[{...before,before,ruleId:"b"}]);
 assert.equal(rules.length,2);
 assert.deepEqual(rules[0].excluded,["DOMAIN|a.example"]);
 assert.ok(rules.every(r=>!r.action));
 const rows=domainIndex(base,{...plan,rules}).rows;
 assert.equal(rows.length,2);
 assert.equal(rows.find(r=>r.type==="DOMAIN")?.ruleId,"b");
 assert.equal(domainIndex(base).rows.length,2);
});
it("preserves the original rule and unrelated IPs when moving the final domain",()=>{
 const own={...plan,rules:[{...make("x"),flows:[{match:"DOMAIN",domain:"x.example"},{match:"IP-CIDR",domain:"192.0.2.0/24"}]}]};
 const before=domainIndex(base,own).rows.find(r=>r.ruleId==="x")!;
 const rules=applyDomainEdits(base,own,[{...before,before,ruleId:"a"}]);
 assert.deepEqual(rules[0].flows,[own.rules[0].flows[1]]);
 assert.equal(own.rules[0].flows.length,2);
 assert.equal(rules[0].action?.policy,"Group-x");
});
it("rejects duplicate definitions and unknown targets",()=>{
 const change={type:"DOMAIN",domain:"A.EXAMPLE.",ruleId:"b"};
 assert.throws(()=>applyDomainEdits(base,plan,[change]));
 assert.throws(()=>applyDomainEdits(base,plan,[{...change,domain:"new.example",ruleId:"unknown"}]));
});
it("excludes external source matches without editing the source",()=>{
 const ref={sourceId:"src",mode:"static" as const,excluded:[],resolved:[{match:"DOMAIN",domain:"s.example"}]};
 const b={...base,rules:[{...make("a"),refs:[ref]},make("b")]};
 const before=domainIndex(b).rows[0];
 assert.equal(before.external,true);
 const next=applyDomainEdits(b,undefined,[{...before,before,ruleId:"b"}]);
 assert.deepEqual(next[0].refs![0].excluded,["DOMAIN|s.example"]);
 assert.equal(ref.excluded.length,0);
 assert.equal(next.length,2);
});
it("restores inheritance on a round trip and keeps a last empty rule",()=>{
 const line=domainIndex(base,plan).rows[0];
 const moved=applyDomainEdits(base,plan,[{before:line,...line,ruleId:"b"}]);
 const middle={...plan,rules:moved};
 const back=domainIndex(base,middle).rows.find(x=>x.ruleId==="b")!;
 assert.deepEqual(applyDomainEdits(base,middle,[{before:back,...back,ruleId:"a"}]),[]);
 const single={...plan,rules:[{...make("x"),flows:[{match:"DOMAIN",domain:"x.example"}]}]};
 const x=domainIndex(base,single).rows.find(x=>x.ruleId==="x")!;
 const result=applyDomainEdits(base,single,[{before:x,...x,ruleId:"b"}]);
 assert.equal(result[0].id,"x");
 assert.deepEqual(result[0].flows,[]);
});
