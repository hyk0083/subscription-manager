import { AirportStatus, AirportSyncStatus, ProxyNodeStatus } from "@prisma/client";
import { AirportsService } from "./airports.service";

describe("AirportsService sync safety", () => {
  const airport = {
    id: "airport-1",
    name: "X-Air",
    status: AirportStatus.ACTIVE,
    subscribeUrlCiphertext: "ciphertext",
    syncIntervalMinutes: 0,
  };
  const parsedNodes = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      name: `Node ${index}`,
      protocol: "anytls" as const,
      server: `node-${index}.example.com`,
      port: 443,
      config: { password: `secret-${index}` },
    }));
  const prisma = {
    airport: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    airportSyncLog: { create: jest.fn() },
    proxyNode: { count: jest.fn() },
  };
  const crypto = { decrypt: jest.fn(() => "https://example.com/sub") };
  const outbound = { get: jest.fn() };
  const parser = {
    parseDocument: jest.fn(),
    fingerprint: jest.fn((node: { name: string }) => node.name),
  };
  const nodes = { upsertAirportNodes: jest.fn() };
  const deviceSync = { refreshForAirport: jest.fn() };
  let service: AirportsService;

  beforeEach(() => {
    jest.clearAllMocks();
    prisma.airport.findFirst.mockResolvedValue(airport);
    prisma.airport.update.mockResolvedValue(airport);
    prisma.proxyNode.count.mockResolvedValue(72);
    outbound.get.mockResolvedValue({ body: Buffer.from("subscription"), headers: {} });
    nodes.upsertAirportNodes.mockResolvedValue({ nodeCount: 72, skippedDuplicates: 0 });
    service = new AirportsService(
      prisma as never,
      crypto as never,
      outbound as never,
      parser as never,
      nodes as never,
      deviceSync as never,
    );
    jest.spyOn(service, "detail").mockResolvedValue(airport as never);
  });

  it("requests Mihomo output and preserves a snapshot when more than half disappears", async () => {
    parser.parseDocument.mockReturnValue({ nodes: parsedNodes(12), skipped: 0 });

    await service.sync(airport.id);

    expect(outbound.get).toHaveBeenCalledWith("https://example.com/sub", {
      userAgent: "clash.meta",
      transientRetries: 1,
    });
    expect(nodes.upsertAirportNodes).not.toHaveBeenCalled();
    expect(deviceSync.refreshForAirport).not.toHaveBeenCalled();
    expect(prisma.airport.update).toHaveBeenLastCalledWith({
      where: { id: airport.id },
      data: expect.objectContaining({
        status: AirportStatus.ERROR,
        lastSyncStatus: AirportSyncStatus.FAILED,
        lastSyncError: expect.stringMatching(/现有 72 个.*本次仅 12 个.*保留原节点/),
      }),
    });
    expect(prisma.airportSyncLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        airportId: airport.id,
        status: AirportSyncStatus.FAILED,
        message: expect.stringMatching(/节点数量异常/),
      }),
    });
  });

  it("accepts a complete Mihomo snapshot", async () => {
    parser.parseDocument.mockReturnValue({ nodes: parsedNodes(72), skipped: 0 });

    await service.sync(airport.id);

    expect(prisma.proxyNode.count).toHaveBeenCalledWith({
      where: { airportId: airport.id, status: ProxyNodeStatus.ACTIVE },
    });
    expect(nodes.upsertAirportNodes).toHaveBeenCalledWith(
      airport.id,
      expect.arrayContaining([expect.objectContaining({ protocol: "anytls" })]),
    );
    expect(deviceSync.refreshForAirport).toHaveBeenCalledWith(airport.id);
    expect(prisma.airport.update).toHaveBeenLastCalledWith({
      where: { id: airport.id },
      data: expect.objectContaining({
        status: AirportStatus.ACTIVE,
        lastSyncStatus: AirportSyncStatus.SUCCESS,
        lastSyncError: null,
      }),
    });
  });
});
