import {
  assertFeatureEnabled,
  findSelectableSpaceMemberProviderSeat,
  modelProviderAllowed,
  modelProviderAllowlist,
  selectableSpaceMemberProviderSeats,
  serverFeatureEnabled,
  sharedSeatOwnerDeparted,
  sharedSeatPickerCatalog,
  sharedSeatRecipient,
  validateBotModelChange,
} from "@rakazo/adapters";
import { ThinkingLevelSchema } from "@rakazo/contracts";
import { ClientError } from "@rakazo/core";
import { assertCanChangeBot, IsolationError, readSpacePolicy, runAsTenant } from "@rakazo/db";
import type { RouterContext } from "./context.js";
import { meDto } from "./shared.js";

export function botProviderSeatRoutes({ authed, deps, botModelValidation }: RouterContext) {
  return {
    listProviderSeats: authed.bots.listProviderSeats.handler(async ({ context, input }) => {
      assertFeatureEnabled("space_member_providers");
      if (input.picker) assertFeatureEnabled("space_provider_model_picker");
      const { actor } = context;
      if (
        !(await deps.prisma.spaceMember.findFirst({
          where: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            space: { deletingAt: null, pausedAt: null },
          },
          select: { id: true },
        }))
      )
        throw new IsolationError();
      const bot = await deps.prisma.bot.findFirst({
        where: { id: input.botId, spaceId: actor.spaceId, archivedAt: null },
        select: {
          userId: true,
          conversationMode: true,
          sharedModelCredentialId: true,
          sharedModelId: true,
          sharedModelThinkingLevel: true,
        },
      });
      if (!bot) throw new IsolationError();
      await assertCanChangeBot(deps.prisma, actor, bot);
      const seats = await selectableSpaceMemberProviderSeats(deps.prisma, actor);
      const departed = bot.sharedModelCredentialId
        ? await sharedSeatOwnerDeparted(deps.prisma, actor, bot.sharedModelCredentialId)
        : false;
      return {
        selectedConnectionId: bot.sharedModelCredentialId,
        selectedModelId: bot.sharedModelId,
        ...(input.picker && serverFeatureEnabled("space_provider_shared_thinking")
          ? {
              selectedThinkingLevel:
                ThinkingLevelSchema.safeParse(bot.sharedModelThinkingLevel).data ?? null,
            }
          : {}),
        selectedSeatStatus: bot.sharedModelCredentialId
          ? departed
            ? ("owner_departed" as const)
            : seats.some(({ id }) => id === bot.sharedModelCredentialId)
              ? ("available" as const)
              : ("unavailable" as const)
          : ("none" as const),
        seats: await Promise.all(
          seats.map(async (seat) => {
            if (input.picker) {
              const catalog = await sharedSeatPickerCatalog(
                { prisma: deps.prisma, secretStore: deps.secrets },
                actor,
                seat.id,
              );
              return {
                ...seat,
                destination: catalog?.destination ?? null,
                models: catalog?.models ?? [],
              };
            }
            const recipient = await sharedSeatRecipient(
              { prisma: deps.prisma, secretStore: deps.secrets },
              actor,
              seat.id,
            );
            return { ...seat, destination: recipient?.name ?? null };
          }),
        ),
      };
    }),
    setProviderSeat: authed.bots.setProviderSeat.handler(async ({ context, input }) => {
      if (input.action === "setThinking") assertFeatureEnabled("space_provider_shared_thinking");
      assertFeatureEnabled("space_member_providers");
      if (input.picker) assertFeatureEnabled("space_provider_model_picker");
      const { actor } = context;
      if (
        !(await deps.prisma.spaceMember.findFirst({
          where: {
            spaceId: actor.spaceId,
            userId: actor.userId,
            space: { deletingAt: null, pausedAt: null },
          },
          select: { id: true },
        }))
      )
        throw new IsolationError();
      const where = { id: input.botId, spaceId: actor.spaceId, archivedAt: null };
      const bot = await deps.prisma.bot.findFirst({
        where,
        select: { userId: true, conversationMode: true },
      });
      if (!bot) throw new IsolationError();
      await assertCanChangeBot(deps.prisma, actor, bot);
      let data = {
        sharedModelCredentialId: null as string | null,
        sharedModelId: null as string | null,
        sharedModelThinkingLevel: null as string | null,
      };
      const followDefault = input.action === "followDefault";
      if (followDefault) {
        if ((await readSpacePolicy(deps.prisma, actor.spaceId)).model) {
          throw new ClientError("BAD_REQUEST", "This space locks the model for all bots.");
        }
        const current = await meDto(deps, actor);
        if (
          current.needsModel ||
          !modelProviderAllowed(modelProviderAllowlist(), "amazon-bedrock") ||
          current.hostCredentialProvider !== "amazon-bedrock" ||
          current.defaultProvider !== input.provider ||
          current.defaultModel !== input.modelId ||
          current.defaultCredentialId !== input.credentialId
        ) {
          throw new ClientError("BAD_REQUEST", "The default model changed. Reopen bot settings.");
        }
      } else if (input.action !== "clear") {
        if ((await readSpacePolicy(deps.prisma, actor.spaceId)).model) {
          throw new ClientError("BAD_REQUEST", "This space locks the model for all bots.");
        }
        const seat = await findSelectableSpaceMemberProviderSeat(
          deps.prisma,
          actor,
          input.connectionId,
        );
        if (!seat)
          throw new ClientError(
            "BAD_REQUEST",
            "This provider connection is no longer available in this space.",
          );
        if (input.picker) {
          const catalog = await sharedSeatPickerCatalog(
            { prisma: deps.prisma, secretStore: deps.secrets },
            actor,
            seat.id,
          );
          const model = catalog?.models.find(({ id }) => id === input.modelId);
          if (!model) {
            throw new ClientError(
              "BAD_REQUEST",
              "Choose a model supported by this provider connection.",
            );
          }
          if (
            input.action === "setThinking" &&
            (!model.thinkingLevels?.length ||
              (input.thinkingLevel !== null && !model.thinkingLevels.includes(input.thinkingLevel)))
          ) {
            throw new ClientError(
              "BAD_REQUEST",
              "Choose a thinking level supported by this provider connection and model.",
            );
          }
        } else {
          const result = await runAsTenant({ spaceId: actor.spaceId, userId: seat.ownerId }, () =>
            validateBotModelChange(botModelValidation(actor), {
              userId: seat.ownerId,
              spaceId: actor.spaceId,
              provider: seat.provider,
              model: input.modelId,
              credentialId: seat.id,
            }),
          );
          if (!result.ok) throw new ClientError("BAD_REQUEST", result.error);
        }
        data = {
          sharedModelCredentialId: seat.id,
          sharedModelId: input.modelId,
          sharedModelThinkingLevel: input.action === "setThinking" ? input.thinkingLevel : null,
        };
      }
      const { count } = await deps.prisma.bot.updateMany({
        where: {
          ...where,
          userId: bot.userId,
          conversationMode: bot.conversationMode,
          ...(input.action === "setThinking"
            ? {
                sharedModelCredentialId: input.connectionId,
                sharedModelId: input.modelId,
              }
            : {}),
        },
        data: followDefault
          ? {
              ...data,
              modelProvider: null,
              modelId: null,
              modelCredentialId: null,
              thinkingLevel: null,
            }
          : data,
      });
      if (count !== 1) throw new IsolationError();
      return { ok: true as const };
    }),
  };
}
