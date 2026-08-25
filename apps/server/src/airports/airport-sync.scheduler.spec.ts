import { AirportSyncScheduler } from "./airport-sync.scheduler";

describe("AirportSyncScheduler", () => {
  it("同步已到期且已启用自动同步的机场", async () => {
    const prisma = {
      airport: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: "airport-1",
            name: "机场 A",
            createdAt: new Date(0),
            lastSyncAt: new Date(0),
            syncIntervalMinutes: 15,
          },
          {
            id: "airport-2",
            name: "机场 B",
            createdAt: new Date(0),
            lastSyncAt: new Date(850_000),
            syncIntervalMinutes: 15,
          },
        ]),
      },
    };
    const airports = { sync: jest.fn().mockResolvedValue(undefined) };
    const scheduler = new AirportSyncScheduler(prisma as any, airports as any);
    const now = jest.spyOn(Date, "now").mockReturnValue(900_001);

    await (scheduler as any).runDueSyncs();

    expect(prisma.airport.findMany).toHaveBeenCalledWith({
      where: { deletedAt: null, syncIntervalMinutes: { gt: 0 } },
      select: expect.any(Object),
    });
    expect(airports.sync).toHaveBeenCalledTimes(1);
    expect(airports.sync).toHaveBeenCalledWith("airport-1");
    now.mockRestore();
  });
});
