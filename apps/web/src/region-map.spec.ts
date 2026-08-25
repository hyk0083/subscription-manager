import assert from "node:assert/strict";
import test from "node:test";
import { regionMapCoordinates } from "./region-map.ts";

test("has a verified anchor for every dashboard region", () => {
  const regions = [
    "美国", "加拿大", "墨西哥", "巴西", "阿根廷", "智利", "英国", "法国", "德国", "荷兰", "瑞士", "意大利", "西班牙",
    "俄罗斯", "土耳其", "阿联酋", "以色列", "南非", "印度", "泰国", "越南", "新加坡", "马来西亚", "印度尼西亚",
    "中国大陆", "香港", "澳门", "台湾", "日本", "韩国", "菲律宾", "澳大利亚", "新西兰",
  ];

  for (const region of regions) {
    const position = regionMapCoordinates[region];
    assert.ok(position, `${region} should have a map anchor`);
    assert.ok(position.x >= 0 && position.x <= 100, `${region} x should be in bounds`);
    assert.ok(position.y >= 0 && position.y <= 100, `${region} y should be in bounds`);
  }
});

test("uses the recalibrated CSV's 660 × 320 pixel anchors for the Americas", () => {
  assert.deepEqual(regionMapCoordinates["美国"], { x: 15.92, y: 36.09 });
  assert.deepEqual(regionMapCoordinates["巴西"], { x: 27.86, y: 70.09 });
  assert.deepEqual(regionMapCoordinates["阿根廷"], { x: 24.88, y: 83.5 });
});
