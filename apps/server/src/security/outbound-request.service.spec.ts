import { BadRequestException } from "@nestjs/common";
import { OutboundRequestService } from "./outbound-request.service";

describe("OutboundRequestService", () => {
  const service = new OutboundRequestService();

  afterEach(() => jest.restoreAllMocks());

  it.each([
    "http://localhost/sub",
    "http://127.0.0.1/sub",
    "http://169.254.169.254/latest/meta-data",
    "http://192.168.1.1/sub",
  ])("rejects SSRF destination %s", async (url) => {
    await expect(service.get(url)).rejects.toThrow(/不允许|受限/);
  });

  it("passes the requested client identity through the airport fetch", async () => {
    const response = { body: Buffer.from("ok"), headers: {} };
    const request = jest
      .spyOn(service as any, "getWithRedirects")
      .mockResolvedValue(response);

    await expect(
      service.get("https://example.com/sub", {
        userAgent: "clash.meta",
        transientRetries: 1,
      }),
    ).resolves.toBe(response);

    expect(request).toHaveBeenCalledWith(
      "https://example.com/sub",
      0,
      { userAgent: "clash.meta", transientRetries: 1 },
    );
  });

  it("retries one transient airport failure and then succeeds", async () => {
    const transient = Object.assign(
      new BadRequestException("机场订阅请求超时"),
      { transient: true },
    );
    const response = { body: Buffer.from("ok"), headers: {} };
    const request = jest
      .spyOn(service as any, "getWithRedirects")
      .mockRejectedValueOnce(transient)
      .mockResolvedValueOnce(response);

    await expect(
      service.get("https://example.com/sub", { transientRetries: 1 }),
    ).resolves.toBe(response);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("does not retry a permanent response error", async () => {
    const request = jest
      .spyOn(service as any, "getWithRedirects")
      .mockRejectedValue(new BadRequestException("机场订阅请求失败（HTTP 403）"));

    await expect(
      service.get("https://example.com/sub", { transientRetries: 1 }),
    ).rejects.toThrow("HTTP 403");
    expect(request).toHaveBeenCalledTimes(1);
  });
});
