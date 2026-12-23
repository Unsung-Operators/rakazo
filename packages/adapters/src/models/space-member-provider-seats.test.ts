import type { listSpaceMemberProviderSeats, PrismaClient } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findSelectableSpaceMemberProviderSeat,
  selectableSpaceMemberProviderSeats,
  sharedSeatOwnerDeparted,
} from "./space-member-provider-seats.js";

const prisma = {} as Pick<PrismaClient, "spaceMember">;
const scope = { spaceId: "space", userId: "viewer" };
const seat = {
  id: "exact",
  provider: "openai",
  label: "Personal",
  ownerId: "owner",
  ownerName: "Owner",
};
const list = vi.fn<typeof listSpaceMemberProviderSeats>();
const sources = { list, isPersonalCli: (provider: string) => provider === "cli" };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("shared seat eligibility", () => {
  it("does not query for seats when disabled", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "false");
    expect(await selectableSpaceMemberProviderSeats(prisma, scope, undefined, sources)).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });

  it("checks the exact seat again and does not substitute another connection", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
    vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "");
    list.mockResolvedValueOnce([seat]).mockResolvedValueOnce([{ ...seat, id: "other" }]);
    expect(await findSelectableSpaceMemberProviderSeat(prisma, scope, "exact", sources)).toEqual(
      seat,
    );
    expect(await findSelectableSpaceMemberProviderSeat(prisma, scope, "exact", sources)).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith(prisma, { ...scope, connectionId: "exact" });
  });

  it("allows fresh fallback only when the original seat owner left and the requester remains", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
    const credentialLookup = vi.fn().mockResolvedValue({ userId: "owner" });
    const membershipLookup = vi
      .fn()
      .mockResolvedValueOnce({ id: "requester-member" })
      .mockResolvedValueOnce(null);
    const db = {
      userModelCredential: { findFirst: credentialLookup },
      spaceMember: { findFirst: membershipLookup },
    } as unknown as Pick<PrismaClient, "spaceMember" | "userModelCredential">;
    await expect(sharedSeatOwnerDeparted(db, scope, "exact")).resolves.toBe(true);
    expect(credentialLookup).toHaveBeenCalledWith({
      where: { id: "exact" },
      select: { userId: true },
    });
    expect(membershipLookup).toHaveBeenCalledTimes(2);
  });

  it("does not treat a revoked/deleted connection as an eligible departure fallback", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
    const credentialLookup = vi.fn().mockResolvedValue(null);
    const membershipLookup = vi.fn().mockResolvedValue({ id: "requester-member" });
    const db = {
      userModelCredential: { findFirst: credentialLookup },
      spaceMember: { findFirst: membershipLookup },
    } as unknown as Pick<PrismaClient, "spaceMember" | "userModelCredential">;
    await expect(sharedSeatOwnerDeparted(db, scope, "exact")).resolves.toBe(false);
    expect(membershipLookup).toHaveBeenCalledTimes(1);
  });

  it("excludes Personal CLI and providers disallowed on the server", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
    vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "openai,cli");
    list.mockResolvedValue([
      seat,
      { ...seat, provider: "cli" },
      { ...seat, provider: "anthropic" },
    ]);
    expect(await selectableSpaceMemberProviderSeats(prisma, scope, undefined, sources)).toEqual([
      seat,
    ]);
  });
});
