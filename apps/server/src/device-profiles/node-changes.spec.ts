import { validateDecisions } from "./node-changes";

const changes = [{ removed:["old"], choices:["new","mac"] },{ removed:["old"], choices:["new"] }];
it("requires explicit decisions for every deleted node across clients",()=>{
  for(const input of [[],[{name:"other",action:"delete"}],[{name:"old",action:"replace",target:"mac"}],
    [{name:"old",action:"keep"},{name:"old",action:"delete"}],[{name:"old",action:"oops"}]]) {
    expect(()=>validateDecisions(changes,input)).toThrow();
  }
  for(const action of ["delete","keep","replace"]){
    expect(validateDecisions(changes,[{name:"old",action,target:"new"}])).toHaveLength(1);
  }
});
it("accepts explicit addition-only confirmation and rejects arbitrary payloads",()=>{
  expect(validateDecisions([{removed:[],choices:[]}],[])).toEqual([]);
  expect(()=>validateDecisions(changes,null)).toThrow();
});
