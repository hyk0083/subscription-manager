import assert from "node:assert/strict";
import test from "node:test";
import { summarizeAirportRegions } from "./airport-regions.ts";

test("shows preferred airport regions in a fixed order and groups the rest", () => {
  assert.deepEqual(
    summarizeAirportRegions(["美国", "韩国", "台湾", "澳门", "香港", "日本", "新加坡"]),
    {
      primary: ["香港", "台湾", "日本", "新加坡", "美国"],
      other: ["韩国", "澳门"],
    },
  );
});

test("omits absent regions and removes duplicate values", () => {
  assert.deepEqual(summarizeAirportRegions(["日本", "日本", "台湾"]), {
    primary: ["台湾", "日本"],
    other: [],
  });
});
