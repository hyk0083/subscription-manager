import { DeviceSyncService, validateSources } from "./device-sync.service";

const yaml = "proxies:\n- {name: hk, type: anytls, server: old.test, port: 443, password: old}\nproxy-groups:\n- {name: A, type: select, proxies: [hk]}\nrules:\n- MATCH,A\n";
const links = [{ airportId: "src", group: "A" }];
const profile = { id: "p", client: "OPENCLASH", updatedAt: new Date(), sourceGroups: links, templateCiphertext: yaml };
const store = {
  clientTemplate: {findMany:jest.fn().mockResolvedValue([]),update:jest.fn()},
  deviceProfile: { findMany: jest.fn(), update: jest.fn() },
  airport: { count: jest.fn() },
  proxyNode: { findMany: jest.fn() },
  $transaction: jest.fn(),
};
const crypto = { decrypt: (s: string) => s, encrypt: (s: string) => s };
const sync = new DeviceSyncService(store as never, crypto as never);

beforeEach(() => {
  jest.clearAllMocks();
  store.airport.count.mockResolvedValue(1);
  store.deviceProfile.findMany.mockResolvedValue([profile]);
  store.proxyNode.findMany.mockResolvedValue([{ name: "hk", server:"new.test", port:443,
    protocol:"anytls", configCiphertext: JSON.stringify({password:"new", "dialer-proxy":"bad"}) }]);
});

it("validates real airport groups and rejects duplicate bindings", async () => {
  await expect(validateSources(store as never,"OPENCLASH",yaml,links)).resolves.toEqual(links);
  await expect(validateSources(store as never,"OPENCLASH",yaml,[...links,...links])).rejects.toThrow();
  await expect(validateSources(store as never,"OPENCLASH",yaml,[{airportId:"src",group:"absent"}])).rejects.toThrow();
});
it("does not touch an unrelated profile or its token", async () => {
  await sync.refreshForAirport("another");
  expect(store.proxyNode.findMany).not.toHaveBeenCalled();
  await sync.refreshForAirport("src");
  expect(store.$transaction).toHaveBeenCalledTimes(1);
  const update=store.deviceProfile.update.mock.calls[0][0];
  expect(update.where).toEqual({id:"p",updatedAt:profile.updatedAt});
  expect(Object.keys(update.data)).toEqual(["templateCiphertext"]);
  expect(update.data.templateCiphertext).toContain("new.test");
  expect(update.data.templateCiphertext).not.toContain("dialer-proxy");
});
it("rejects an invalid group before publishing the batch", async () => {
  store.deviceProfile.findMany.mockResolvedValue([profile, {...profile,id:"q",sourceGroups:[{airportId:"src",group:"missing"}]}]);
  await expect(sync.refreshForAirport("src")).rejects.toThrow();
  expect(store.$transaction).not.toHaveBeenCalled();
});
it("requires confirmation when airport node names change", async () => {
  store.proxyNode.findMany.mockResolvedValue([{ name: "sg", server:"new.test", port:443,
    protocol:"anytls", configCiphertext: JSON.stringify({password:"new"}) }]);
  await expect(sync.refreshForAirport("src")).rejects.toThrow("节点发生变化");
  expect(store.$transaction).not.toHaveBeenCalled();
});
it("passes an explicit repair mapping while refreshing an airport", async () => {
  store.deviceProfile.findMany.mockResolvedValue([{...profile, templateCiphertext: yaml
    .replace("proxy-groups:", "proxy-groups:\n- {name: OnlyOld, type: select, proxies: [hk]}")}]);
  store.proxyNode.findMany.mockResolvedValue([{ name: "sg", server:"new.test", port:443,
    protocol:"anytls", configCiphertext: JSON.stringify({password:"new"}) }]);
  await sync.refreshForAirport("src", { hk: "sg" });
  expect(store.deviceProfile.update.mock.calls[0][0].data.templateCiphertext).toContain("name: sg");
});

it("refreshes independent templates even when there are no live links", async()=>{
  store.deviceProfile.findMany.mockResolvedValue([]);
  store.clientTemplate.findMany.mockResolvedValueOnce([{userId:"u",client:"OPENCLASH",sourceGroups:links,
    templateCiphertext:yaml,updatedAt:profile.updatedAt,enableVless:false}]);
  await sync.refreshForAirport("src");
  expect(store.clientTemplate.update.mock.calls[0][0].data.templateCiphertext).toContain("new.test");
  expect(store.deviceProfile.update).not.toHaveBeenCalled();
});
