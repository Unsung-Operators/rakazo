import type { PrismaClient } from "@rakazo/db";
import { listSpaceMemberProviderSeats } from "@rakazo/db";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  findSelectableSpaceMemberProviderSeat,
  selectableSpaceMemberProviderSeats,
} from "./space-member-provider-seats.js";

vi.mock("@rakazo/db", () => ({ listSpaceMemberProviderSeats: vi.fn() }));
vi.mock("../cli-models/personal-cli-connections.js", () => ({
  connectablePersonalCli: (provider: string) => provider === "cli",
}));

const prisma = {} as Pick<PrismaClient, "spaceMember">;
const scope = { spaceId: "space", userId: "viewer" };
const seat = {
  id: "exact",
  provider: "openai",
  label: "Personal",
  ownerId: "owner",
  ownerName: "Owner",
};
const list = vi.mocked(listSpaceMemberProviderSeats);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe("shared seat eligibility", () => {
  it("does not query for seats when disabled", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "false");
    expect(await selectableSpaceMemberProviderSeats(prisma, scope)).toEqual([]);
    expect(list).not.toHaveBeenCalled();
  });

  it("checks the exact seat again and does not substitute another connection", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
    vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "");
    list.mockResolvedValueOnce([seat]).mockResolvedValueOnce([{ ...seat, id: "other" }]);
    expect(await findSelectableSpaceMemberProviderSeat(prisma, scope, "exact")).toEqual(seat);
    expect(await findSelectableSpaceMemberProviderSeat(prisma, scope, "exact")).toBeNull();
    expect(list).toHaveBeenCalledTimes(2);
    expect(list).toHaveBeenLastCalledWith(prisma, { ...scope, connectionId: "exact" });
  });

  it("excludes Personal CLI and providers disallowed on the server", async () => {
    vi.stubEnv("FEATURE_SPACE_MEMBER_PROVIDERS", "true");
    vi.stubEnv("RAKAZO_MODEL_PROVIDER_ALLOWLIST", "openai,cli");
    list.mockResolvedValue([
      seat,
      { ...seat, provider: "cli" },
      { ...seat, provider: "anthropic" },
    ]);
    expect(await selectableSpaceMemberProviderSeats(prisma, scope)).toEqual([seat]);
  });
});
