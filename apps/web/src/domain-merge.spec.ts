import { it } from "node:test";
import assert from "node:assert/strict";
import { domainChanges, mergedRules, prepareDomains } from "./domain-merge.ts";
import type { Plan, Workspace } from "./routing-types";

const plan: Plan = { id: "child", name: "家庭", userId: "u", username: "Harry", baseId: "master", rules: [] };
const workspace = {
  bases: [{ id: "master", name: "基础", fallback: null, rules: [
    { id: "media", name: "媒体", enabled: true, flows: [{ match: "DOMAIN-SUFFIX", domain: "old.example" }], refs: [], excluded: [], action: { type: "policy", policy: "Proxy" } },
  ] }], plans: [plan], devices: [
    { id: "a", planId: "child", enabled: true, nodes: ["US1", "US2"], policies: ["Proxy"], name: "a", client: "OPENCLASH", username: "Harry", fallback: "Proxy", url: "", reusable: true },
    { id: "b", planId: "child", enabled: true, nodes: ["US1"], policies: ["Proxy"], name: "b", client: "STASH", username: "Harry", fallback: "Proxy", url: "", reusable: true },
  ], revision: "r", common: [], fallback: null, sources: [], airports: [], regions: [], users: [], actorId: "u",
} as Workspace;

it("compares current rules, auto-matches groups and limits fixed nodes to the device intersection", () => {
  const session = prepareDomains(workspace, plan, [
    { type: "DOMAIN-SUFFIX", domain: "old.example", source: "Proxy" },
    { type: "DOMAIN", domain: "new.example", source: "媒体" },
  ]);
  assert.deepEqual(session.rows.map((row) => row.status), ["重复", "新增"]);
  assert.deepEqual(session.targets.filter((target) => target.kind === "指定节点").map((target) => target.label), ["US1"]);
  assert.equal(session.rows[1].target, "rule:media");
});

it("merges selected domains into child overrides without changing the base and supports a fixed node", () => {
  const session = prepareDomains(workspace, plan, [{ type: "DOMAIN", domain: "fixed.example", source: "Unknown" }]);
  const fixed = session.targets.find((target) => target.kind === "指定节点")!;
  Object.assign(session.rows[0], { selected: true, target: fixed.key });
  const next = mergedRules(session);
  assert.equal(next.length,1);
  assert.deepEqual({name:next[0].name,action:next[0].action,flows:next[0].flows}, { name: "固定 · US1", action: { type: "select", members: ["US1"] }, flows: [{ match: "DOMAIN", domain: "fixed.example" }] });
  assert.deepEqual(workspace.bases[0].rules[0].flows, [{ match: "DOMAIN-SUFFIX", domain: "old.example" }]);
  assert.deepEqual(domainChanges(session), [{ domain: "fixed.example", from: "未收录", to: "US1", fixed: true }]);
});

it("requires explicit confirmation before moving a conflicting domain", () => {
  const session = prepareDomains(workspace, plan, [{ type: "DOMAIN-SUFFIX", domain: "old.example", source: "DIRECT" }]);
  Object.assign(session.rows[0], { selected: true, target: "DIRECT" });
  assert.throws(() => mergedRules(session), /明确确认/);
  session.rows[0].conflictResolved = true;
  const next = mergedRules(session);
  assert.deepEqual(next.find((rule) => rule.id === "media")?.excluded, ["DOMAIN-SUFFIX|old.example"]);
  assert.deepEqual(next.find((rule) => rule.id !== "media")?.action, { type: "DIRECT" });
});

it("keeps inherited flows while child additions take precedence and respects typed exclusions", () => {
  const child = { ...plan, rules: [{ id: "media", flows: [{ match: "DOMAIN", domain: "child.example" }], excluded: ["DOMAIN-SUFFIX|old.example"] }] };
  const session = prepareDomains(workspace, child, [
    { type: "DOMAIN", domain: "child.example", source: "Proxy" },
    { type: "DOMAIN-SUFFIX", domain: "old.example", source: "Proxy" },
  ]);
  assert.deepEqual(session.rows.map((row) => row.status), ["重复", "新增"]);
});
