import { UserRole } from "@prisma/client";
import { ForbiddenException } from "@nestjs/common";
import { extraRules, readRuleLists, saveRules } from "./domain-rules";
import { renderDeviceTemplate } from "./device-profile-renderer";

const owner = { id: "harry", username: "Harry", role: UserRole.USER };
const admin = { ...owner, id: "root", role: UserRole.ADMIN };
const domain = "example.org";
const common = { domain, match: "DOMAIN-SUFFIX", policy: "DIRECT" } as const;
const personal = { ...common, policy: "REJECT" } as const;
const device = { ...common, match: "DOMAIN" } as const;
function database() {
  const data = new Map();
  return { domainRuleList: {
    upsert: async ({ create }: any) => data.set(create.scope, create),
    findMany: async ({where}: any) => where.scope.in.map((k:string)=>data.get(k)).filter(Boolean),
  } } as never;
}
it("only administrators edit the shared list and personal overrides do not cross accounts", async () => {
  const db = database();
  await expect(saveRules(db, owner, "common", [common])).rejects.toThrow(ForbiddenException);
  await saveRules(db, admin, "common", [common]);
  await saveRules(db, owner, "personal", [personal]);
  expect(await readRuleLists(db,"other")).toEqual({common:[common], personal:[]});
  await saveRules(db, owner, "personal", []);
  expect(await extraRules(db, owner.id)).toEqual([common]);
});
it("renders device then personal then common before the client's baseline", async () => {
  const db = database();
  await saveRules(db, admin,"common",[common]);
  await saveRules(db, owner,"personal",[personal]);
  const rules=[device,...await extraRules(db,owner.id)];
  for (const client of ["SURGE_MAC","SURGE_IOS","OPENCLASH","STASH","SHADOWROCKET"] as const) {
    const base=client.startsWith("SURGE")?"[Rule]\nFINAL,DIRECT":"rules:\n- MATCH,DIRECT";
    const text=renderDeviceTemplate(client,base,rules);
    expect(text.split("\n").slice(1,4).map(r=>r.replace(/^- /,""))).toEqual([
      "DOMAIN,example.org,DIRECT","DOMAIN-SUFFIX,example.org,REJECT","DOMAIN-SUFFIX,example.org,DIRECT"
    ]);
  }
});
