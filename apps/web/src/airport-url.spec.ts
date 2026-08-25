import test from "node:test";
import assert from "node:assert/strict";
import { isHttpSubscriptionUrl } from "./airport-url.ts";

test("accepts a Punycode airport subscription URL", () => {
  assert.equal(
    isHttpSubscriptionUrl(
      "https://example.xn--fiqs8s/subscription?token=example-token",
    ),
    true,
  );
});

test("rejects unsupported subscription URL protocols", () => {
  assert.equal(isHttpSubscriptionUrl("ftp://example.com/sub"), false);
});
