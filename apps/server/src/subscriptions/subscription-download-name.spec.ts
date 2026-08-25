import { subscriptionDownloadName } from "./subscription-download-name";

describe("subscriptionDownloadName", () => {
  it("uses the subscription name as an ASCII YAML filename", () => {
    expect(subscriptionDownloadName("test")).toBe('inline; filename="test.yaml"');
  });

  it("provides a UTF-8 filename for Chinese subscription names", () => {
    expect(subscriptionDownloadName("塔台")).toBe(
      "inline; filename=\"subscription.yaml\"; filename*=UTF-8''%E5%A1%94%E5%8F%B0.yaml",
    );
  });

  it("removes unsafe filename characters", () => {
    expect(subscriptionDownloadName('test/backup: "v1"')).toBe(
      'inline; filename="test-backup-v1.yaml"',
    );
  });
});
