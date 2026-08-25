import test from "node:test";
import assert from "node:assert/strict";
import { preparePolicyGroupFlows, validatePolicyGroupFlows } from "./policy-group-flows.ts";

test("allows a policy group with no traffic flows", () => {
  assert.deepEqual(validatePolicyGroupFlows([]), []);
  assert.deepEqual(preparePolicyGroupFlows([]), []);
});

test("rejects incomplete traffic flows when present", () => {
  assert.throws(
    () => validatePolicyGroupFlows([{ type: "DOMAIN-SUFFIX", value: "  " }]),
    /请完整填写每条分流规则/,
  );
});
