import { PrismaService } from '../prisma.service';
import { SecretCryptoService } from '../security/secret-crypto.service';
import { buildLibrary } from './routing-library';
import { Prisma } from '@prisma/client';

export const LIBRARY_SCOPE = 'routing:template-domain-baseline:v1';

// Explicit one-time import, only after an administrator selects trusted templates.
// Server startup never implicitly publishes domains from user profiles.
export async function initializeLibrary(db: PrismaService,crypto:SecretCryptoService,ownerId:string,privateDomains:string[]){
  const profiles=await db.deviceProfile.findMany({where:{userId:ownerId,enabled:true},orderBy:{id:'asc'}});
  if(!profiles.length)throw new Error("No enabled templates");
  const common=buildLibrary(profiles.map(p=>({client:p.client,template:crypto.decrypt(p.templateCiphertext)})),privateDomains);
  const featured=['Google','YouTube','OpenAI','Netflix','Telegram','Apple'];
  const rank=(s:string)=>featured.includes(s)?featured.indexOf(s):100;
  common.sort((a,b)=>rank(a.name)-rank(b.name));
  if(!common.length)throw new Error("No shared domain rules");
  const rules=common as unknown as Prisma.InputJsonValue;
  await db.$transaction(async tx=>{
    const master=await tx.routingPlan.findUniqueOrThrow({where:{id:"master"}});
    if(!Array.isArray(master.rules)||master.rules.length)throw new Error("Master contains existing rules; not overwritten");
    await tx.domainRuleList.create({data:{scope:LIBRARY_SCOPE,rules}});
    await tx.routingPlan.update({where:{id:master.id,version:master.version},data:{rules,version:{increment:1}}});
  });
  return {groups:common.length,domains:common.reduce((n,g)=>n+g.flows.length,0)};
}
