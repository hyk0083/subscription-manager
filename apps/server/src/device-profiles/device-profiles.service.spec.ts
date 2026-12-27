import { ForbiddenException, NotFoundException } from "@nestjs/common";
import { DeviceClient, UserRole, UserStatus } from "@prisma/client";
import { DeviceProfilesService } from "./device-profiles.service";

describe("DeviceProfilesService", () => {
  const admin = { id: "admin", username: "admin", role: UserRole.ADMIN };
  const owner = { id: "owner", username: "harry", role: UserRole.USER };
  const other = { id: "other", username: "other", role: UserRole.USER };
  const stored = {
    id: "device",
    userId: owner.id,
    name: "Home OpenClash",
    client: DeviceClient.OPENCLASH,
    enabled: true,
    token: "a".repeat(43),
    rules: [],
    templateCiphertext: "ciphertext",
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const prisma = {
    user: { findUnique: jest.fn() },
    subscription: { findUnique: jest.fn() },
    domainRuleList: { findMany: jest.fn().mockResolvedValue([]) },
    deviceProfile: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
  };
  const crypto = { encrypt: jest.fn((value) => `encrypted:${value}`), decrypt: jest.fn(() => "rules:\n- MATCH,DIRECT\n") };
  let service: DeviceProfilesService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new DeviceProfilesService(prisma as never, crypto as never, {download: async () => "DOMAIN-SUFFIX,example.org,DIRECT"} as never, {} as never);
    prisma.subscription.findUnique.mockResolvedValue(null);
  });

  it("creates disabled encrypted profiles without returning templates", async () => {
    prisma.user.findUnique.mockResolvedValue({ id: owner.id, status: UserStatus.ACTIVE });
    prisma.deviceProfile.create.mockImplementation(async ({ data }) => ({
      ...stored,
      ...data,
      user: { username: owner.username },
    }));
    const result = await service.create({
      userId: owner.id,
      name: stored.name,
      client: DeviceClient.OPENCLASH,
      template: "rules:\n- MATCH,DIRECT\n",
      rules: [],
    });
    expect(prisma.deviceProfile.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ enabled: false, templateCiphertext: expect.stringMatching(/^encrypted:/) }),
      }),
    );
    expect(result).not.toHaveProperty("template");
    expect(result).not.toHaveProperty("templateCiphertext");
  });

  it("requires owners to use the new plan editor", async () => {
    prisma.deviceProfile.findUnique.mockResolvedValue(stored);
    prisma.deviceProfile.update.mockResolvedValue({ ...stored, user: { username: owner.username } });
    await expect(
      service.update(stored.id, { sourceGroups: [{ airportId: "a", group: "A" }] }, owner),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.update(stored.id, { name: "renamed" }, owner),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.update(stored.id, { rules: [] }, owner),
    ).rejects.toThrow("规则管理");
    await expect(
      service.update(stored.id, { enabled: false }, admin),
    ).resolves.toMatchObject({ id: stored.id });
  });

  it("prevents non-owners and disabled profiles", async () => {
    prisma.deviceProfile.findUnique.mockResolvedValue(stored);
    await expect(service.rotate(stored.id, other)).rejects.toBeInstanceOf(ForbiddenException);
    prisma.deviceProfile.findUnique.mockResolvedValue({
      ...stored,
      enabled: false,
      user: { status: UserStatus.ACTIVE },
    });
    await expect(service.publicFile(stored.token)).rejects.toBeInstanceOf(NotFoundException);
  });

  it("renders enabled profiles for active owners", async () => {
    prisma.deviceProfile.findUnique.mockResolvedValue({
      ...stored,
      rules: [{ domain: "example.org", match: "DOMAIN-SUFFIX", policy: "DIRECT" }],
      user: { status: UserStatus.ACTIVE },
    });
    const result = await service.publicFile(stored.token);
    expect(result?.content).toContain("DOMAIN-SUFFIX,example.org,DIRECT");
    expect(result?.extension).toBe("yaml");
    expect(crypto.decrypt).toHaveBeenCalledWith("ciphertext");
  });
});
