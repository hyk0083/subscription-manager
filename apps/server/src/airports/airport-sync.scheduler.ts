import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { PrismaService } from "../prisma.service";
import { AirportsService } from "./airports.service";

const CHECK_INTERVAL_MS = 60_000;

@Injectable()
export class AirportSyncScheduler implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AirportSyncScheduler.name);
  private timer?: NodeJS.Timeout;
  private checking = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly airports: AirportsService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.runDueSyncs(), CHECK_INTERVAL_MS);
    void this.runDueSyncs();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async runDueSyncs() {
    if (this.checking) return;
    this.checking = true;
    try {
      const candidates = await this.prisma.airport.findMany({
        where: { deletedAt: null, syncIntervalMinutes: { gt: 0 } },
        select: {
          id: true,
          name: true,
          createdAt: true,
          lastSyncAt: true,
          syncIntervalMinutes: true,
        },
      });
      const now = Date.now();
      for (const airport of candidates) {
        const baseline = airport.lastSyncAt ?? airport.createdAt;
        if (now - baseline.getTime() < airport.syncIntervalMinutes * 60_000)
          continue;
        try {
          await this.airports.sync(airport.id);
        } catch (error) {
          // sync() records normal fetch/parse failures itself. This only covers
          // collisions and unexpected errors so the remaining airports continue.
          this.logger.warn(
            `自动同步机场「${airport.name}」未执行：${error instanceof Error ? error.message : "未知错误"}`,
          );
        }
      }
    } finally {
      this.checking = false;
    }
  }
}
