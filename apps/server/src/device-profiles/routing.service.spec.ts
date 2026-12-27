import { RoutingService } from "./routing.service";
import { UserRole } from "@prisma/client";
import { ForbiddenException, ConflictException } from "@nestjs/common";
const user = {id:"owner",username:"member",role:UserRole.USER};
const master = { id:"master",userId:null,rules:[],history:[],version:1, fallback:null };
const child = { ...master,id:"child",userId:user.id,user:{username:user.username,status:"ACTIVE"},name:"Work" };
const profile={id:"mac",userId:user.id,user:child.user,enabled:true,planId:"child",updatedAt:new Date(),client:"SURGE_MAC",name:"Laptop",templateCiphertext:"example",token:"a".repeat(43)};
function fixture(){
 const db={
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
