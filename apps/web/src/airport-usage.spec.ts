import test from "node:test";
import assert from "node:assert/strict";
import { remainingTrafficBytes, usageProgress } from "./airport-usage.ts";

test("derives remaining traffic from total minus used traffic", () => {
  assert.equal(remainingTrafficBytes("13390000000", "200000000000"), "186610000000");
});

test("uses remaining traffic as the progress bar length", () => {
  assert.deepEqual(usageProgress("8140000000", "200000000000"), {
    percent: 95,
    status: "success",
  });
});

test("shows an orange progress bar when remaining traffic is between 10 and 30 percent", () => {
  assert.deepEqual(usageProgress("750", "1000"), {
    percent: 25,
    status: "normal",
  });
});

test("shows a red progress bar when 10 percent or less remains", () => {
  assert.deepEqual(usageProgress("900", "1000"), {
    percent: 10,
    status: "exception",
  });
});

test("does not create a progress bar without a usable traffic total", () => {
  assert.equal(usageProgress("10", "0"), null);
});
