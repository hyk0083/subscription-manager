import { it } from "node:test";
import assert from "node:assert/strict";
import { domainChanges, mergedRules, prepareDomains } from "./domain-merge.ts";
import type { Plan, Workspace } from "./routing-types";

const plan: Plan = { id: "child", name: "家庭", userId: "u", username: "Harry", baseId: "master", rules: [] };
const workspace = {
  bases: [{ id: "master", name: "基础", fallback: null, rules: [
    { id: "media", name: "媒体", enabled: true, flows: [{ match: "DOMAIN-SUFFIX", domain: "old.example" }], refs: [], excluded: [], action: { type: "policy", policy: "Proxy" } },
    { id: "direct", name: "国内直连", enabled: true, flows: [{ match: "DOMAIN-SUFFIX", domain: "local.example" }], refs: [], excluded: [], action: { type: "DIRECT" } },
  ] }], plans: [plan], devices: [], revision: "r", common: [], fallback: null, sources: [], airports: [], regions: [], users: [], actorId: "u",
} as Workspace;

it("matches imports only to existing distribution rules by name or an unambiguous policy alias", () => {
  const session = prepareDomains(workspace, plan, [
    { type: "DOMAIN-SUFFIX", domain: "old.example", source: "Proxy" },
    { type: "DOMAIN", domain: "new.example", source: "媒体" },
    { type: "DOMAIN", domain: "unknown.example", source: "US1" },
  ]);
  assert.deepEqual(session.rows.map((row) => row.status), ["重复", "新增", "新增"]);
  assert.deepEqual(session.targets.map((target) => target.label), ["媒体", "国内直连"]);
  assert.equal(session.rows[1].target, "rule:media");
  assert.equal(session.rows[2].target, "");
});

it("adds a domain to an existing rule without creating a new rule or changing its action", () => {
  const session = prepareDomains(workspace, plan, [{ type: "DOMAIN", domain: "new.example", source: "媒体" }]);
  Object.assign(session.rows[0], { selected: true, target: "rule:media" });
  const next = mergedRules(session);
  assert.deepEqual(next, [{ id: "media", flows: [{ match: "DOMAIN", domain: "new.example" }] }]);
  assert.deepEqual(domainChanges(session), [{ domain: "new.example", from: "未收录", to: "媒体" }]);
  assert.deepEqual(workspace.bases[0].rules[0].action, { type: "policy", policy: "Proxy" });
});

it("moves a conflicting inherited domain only after explicit confirmation", () => {
  const session = prepareDomains(workspace, plan, [{ type: "DOMAIN-SUFFIX", domain: "old.example", source: "DIRECT" }]);
  Object.assign(session.rows[0], { selected: true, target: "rule:direct" });
  assert.throws(() => mergedRules(session), /明确确认/);
  session.rows[0].conflictResolved = true;
  const next = mergedRules(session);
  assert.deepEqual(next.find((rule) => rule.id === "media")?.excluded, ["DOMAIN-SUFFIX|old.example"]);
  assert.deepEqual(next.find((rule) => rule.id === "direct")?.flows, [{ match: "DOMAIN-SUFFIX", domain: "old.example" }]);
  assert.equal(next.some((rule) => !["media", "direct"].includes(rule.id)), false);
});

it("rejects a target that is not an existing enabled distribution rule", () => {
  const session = prepareDomains(workspace, plan, [{ type: "DOMAIN", domain: "new.example", source: "Unknown" }]);
  Object.assign(session.rows[0], { selected: true, target: "node:US1" });
  assert.throws(() => mergedRules(session), /没有选择引用规则/);
});
