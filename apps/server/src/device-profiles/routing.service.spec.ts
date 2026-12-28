import { RoutingService } from "./routing.service";
import { UserRole } from "@prisma/client";
import { ForbiddenException, ConflictException } from "@nestjs/common";
const user = {id:"owner",username:"member",role:UserRole.USER};
const master = { id:"master",userId:null,rules:[],history:[],version:1, fallback:null };
const child = { ...master,id:"child",userId:user.id,user:{username:user.username,status:"ACTIVE"},name:"Work" };
const profile={id:"mac",userId:user.id,user:child.user,enabled:true,planId:"child",updatedAt:new Date(),client:"SURGE_MAC",name:"Laptop",templateCiphertext:"example",token:"a".repeat(43)};
function fixture(){
 const db={
  clientTemplate:{findMany:jest.fn().mockResolvedValue([])},
  managedPolicyGroup:{findMany:jest.fn().mockResolvedValue([])},
  deviceDownload:{groupBy:jest.fn().mockResolvedValue([])},
  domainRuleList:{findUnique:jest.fn().mockResolvedValue(null)},
  routingPlan:{findMany:jest.fn().mockResolvedValue([master,child]),updateMany:jest.fn()},
  user:{findMany:jest.fn().mockResolvedValue([user])},
  ruleSet:{findMany:jest.fn().mockResolvedValue([])},
  deviceProfile:{findMany:jest.fn().mockResolvedValue([profile])},
 };
 const service=new RoutingService(db as never,{decrypt:()=>"[Proxy]\n[Proxy Group]\n[Rule]\nFINAL,DIRECT"} as never);
 return {db,service};
}
it("does not expose encrypted templates or another account's data", async()=>{
 const {db,service}=fixture();
 const ws=await service.workspace(user);
 expect(db.deviceProfile.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{userId:"owner"}}));
 expect(ws.devices[0]).not.toHaveProperty("templateCiphertext");
 expect(ws.plans[0]).not.toHaveProperty("history");
 await expect(service.generate(user,"child",{revision:ws.revision,deviceIds:["other"]})).rejects.toThrow(ForbiddenException);
 await expect(service.save(user,"master",{revision:ws.revision,rules:[]})).rejects.toThrow(ForbiddenException);
 await expect(service.save(user,"child",{revision:"old",rules:[]})).rejects.toThrow(ConflictException);
 expect(db.routingPlan.updateMany).not.toHaveBeenCalled();
});
it("blocks invalid strategies before publishing",async()=>{
 const {db,service}=fixture();
 const ws=await service.workspace(user);
 await expect(service.save(user,"child",{revision:ws.revision,rules:[{
  id:"local",name:"Missing",flows:[{match:"DOMAIN",domain:"site.example"}],action:{type:"policy",policy:"not-a-group"}
 }]})).rejects.toThrow();
 expect(db.routingPlan.updateMany).not.toHaveBeenCalled();
});

describe("independent routing bases",()=>{
  const admin={...user,role:UserRole.ADMIN};
  const custom={...master,id:"base-b",name:"Work base",fallback:"REJECT",rules:[
    {id:"web",name:"Web",enabled:true,flows:[{match:"DOMAIN",domain:"work.example"}],refs:[],excluded:[],action:{type:"DIRECT"}},
  ]};
  const linked={...child,baseId:custom.id};
  const existing={...master,name:"Default"};
  const device={...profile,planId:linked.id};
  function setup(){
    const f=fixture();
    f.db.routingPlan.findMany.mockResolvedValue([existing,custom,linked]);
    f.db.deviceProfile.findMany.mockResolvedValue([device]);
    const operations={
      create:jest.fn(),deleteMany:jest.fn().mockResolvedValue({count:1}),
      findFirst:jest.fn().mockResolvedValue({...linked,base:custom}),
      findUnique:jest.fn().mockResolvedValue(existing),
    };
    Object.assign(f.db.routingPlan,operations);
    return {...f,operations};
  }
  it("returns all bases but scopes children by user and carries the selected base",async()=>{
    const {db,service}=setup();
    const w=await service.workspace(user);
    expect(w.bases.map(b=>b.id)).toEqual(["master","base-b"]);
    expect(w.plans).toHaveLength(1);
    expect(w.plans[0].baseId).toBe("base-b");
    expect(db.routingPlan.findMany.mock.calls[0][0].where.OR).toEqual([{userId:null},{userId:"owner"}]);
  });
  it("uses the linked parent for downloads and the default for standalone links",async()=>{
    const {service}=setup();
    expect(await service.current(device as never)).toMatchObject({fallback:"REJECT",rows:[{domain:"work.example",policy:"DIRECT"}]});
    expect(await service.current({...device,planId:null} as never)).toMatchObject({fallback:null,rows:[]});
  });
  it("restricts base operations and disallows copying from user rules",async()=>{
    const {service,operations}=setup();
    const {revision}=await service.workspace(admin);
    await expect(service.createBase(user,{revision,name:"copy"})).rejects.toThrow(ForbiddenException);
    await expect(service.removeBase(user,custom.id,{revision})).rejects.toThrow(ForbiddenException);
    await expect(service.save(user,custom.id,{revision,rules:[]})).rejects.toThrow(ForbiddenException);
    await expect(service.createBase(admin,{revision,name:"copy",copyFrom:linked.id})).rejects.toThrow();
    await expect(service.createBase(admin,{revision,name:custom.name})).rejects.toThrow();
    await expect(service.removeBase(admin,"master",{revision})).rejects.toThrow();
    await expect(service.removeBase(admin,custom.id,{revision})).rejects.toThrow();
    expect(operations.deleteMany).not.toHaveBeenCalled();
    await service.createBase(admin,{revision,name:"copy",copyFrom:custom.id});
    expect(operations.create).toHaveBeenCalledWith({data:{name:"copy",rules:custom.rules,fallback:"REJECT"}});
  });
  it("blocks switching to a base missing overridden groups",async()=>{
    const {db,service}=setup();
    db.routingPlan.findMany.mockResolvedValue([existing,custom,{...linked,rules:[{id:"web",enabled:false}]}]);
    const {revision}=await service.workspace(user);
    await expect(service.save(user,child.id,{revision,baseId:"master",rules:[]})).rejects.toThrow(/不兼容/);
    expect(db.routingPlan.updateMany).not.toHaveBeenCalled();
  });
});

it("leaves an existing client in place and rejects moving another link",async()=>{
 const {db,service}=fixture();
 db.deviceProfile.findMany.mockResolvedValue([profile,{...profile,id:"another",planId:"elsewhere"}]);
 const {revision}=await service.workspace(user);
 const result=await service.generate(user,"child",{revision,clients:["SURGE_MAC","SURGE_MAC"]});
 expect(result.devices.map(d=>d.planId)).toEqual(["child","elsewhere"]);
 await expect(service.generate(user,"child",{revision,deviceIds:["another"]})).rejects.toThrow(ForbiddenException);
});

it("limits generation to one client and rejects invalid settings before saving",async()=>{
 const {db,service}=fixture();
 const {revision}=await service.workspace(user);
 await expect(service.generate(user,"child",{revision,clients:["SURGE_MAC","SURGE_IOS"]})).rejects.toThrow("一个客户端");
 await expect(service.save(user,"child",{revision,rules:[],clientSettings:{client:"OPENCLASH",settings:{dns:"system"}}})).rejects.toThrow();
 expect(db.routingPlan.updateMany).not.toHaveBeenCalled();
});

describe("child plan deletion",()=>{
  it("rejects stale revisions, base rules and other users' plans before changing links",async()=>{
    const {db,service}=fixture();
    const transaction=jest.fn();
    Object.assign(db,{$transaction:transaction});
    const {revision}=await service.workspace(user);
    await expect(service.removePlan(user,"child",{revision:"stale"})).rejects.toThrow(ConflictException);
    await expect(service.removePlan(user,"master",{revision})).rejects.toThrow();
    await expect(service.removePlan({...user,id:"other"},"child",{revision})).rejects.toThrow();
    expect(transaction).not.toHaveBeenCalled();
  });
});

it("deletes only confirmed links of the same owner before deleting the child",async()=>{
  const {db,service}=fixture();
  const {revision}=await service.workspace(user);
  const tx={deviceProfile:{deleteMany:jest.fn().mockResolvedValue({count:1})},routingPlan:{deleteMany:jest.fn().mockResolvedValue({count:1})}};
  Object.assign(db,{$transaction:(run:Function)=>run(tx)});
  await expect(service.removePlan(user,"child",{revision})).rejects.toThrow(ConflictException);
  expect(tx.deviceProfile.deleteMany).not.toHaveBeenCalled();
  await service.removePlan(user,"child",{revision,deleteLinks:true});
  expect(tx.deviceProfile.deleteMany).toHaveBeenCalledWith({where:{planId:"child",userId:"owner",OR:[{id:profile.id,updatedAt:profile.updatedAt}]}});
  expect(tx.routingPlan.deleteMany).toHaveBeenCalledWith({where:{id:"child",userId:"owner",version:1,children:{none:{}},devices:{none:{}}}});
  tx.deviceProfile.deleteMany.mockResolvedValue({count:0});
  await expect(service.removePlan(user,"child",{revision,deleteLinks:true})).rejects.toThrow(ConflictException);
  expect(tx.routingPlan.deleteMany).toHaveBeenCalledTimes(1);
});


it("offers template metadata without exposing secrets or creating a device",async()=>{
 const {db,service}=fixture();
 db.deviceProfile.findMany.mockResolvedValue([]);
 db.clientTemplate.findMany.mockResolvedValue([{...profile,templateCiphertext:"secret"}]);
 const workspace=await service.workspace(user);
 expect(workspace.devices).toEqual([]);
 expect(workspace.clientTemplates[0]).toMatchObject({userId:"owner",client:"SURGE_MAC",policies:["DIRECT","REJECT"],nodes:[]});
 expect(workspace.clientTemplates[0]).not.toHaveProperty("templateCiphertext");
 expect(workspace.clientTemplates[0]).not.toHaveProperty("token");
 expect(db.clientTemplate.findMany).toHaveBeenCalledWith(expect.objectContaining({where:{userId:user.id}}));
 await expect(service.generate(user,"child",{revision:workspace.revision,clients:["SURGE_IOS"]})).rejects.toThrow("基础模板");
});
