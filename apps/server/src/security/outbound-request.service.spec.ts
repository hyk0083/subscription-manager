import { OutboundRequestService } from "./outbound-request.service";

describe("OutboundRequestService", () => {
  const service = new OutboundRequestService();

  it.each([
    "http://localhost/sub",
    "http://127.0.0.1/sub",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.1/sub",
  ])("rejects SSRF destination %s", async (url) => {
    await expect(service.get(url)).rejects.toThrow(/不允许|受限/);
  });
});
