import { Trans, useLingui } from "@lingui/react/macro";
import type { ThinkingLevel } from "@rakazo/contracts";
import { canonicalPiProviderId, ThinkingLevelSchema } from "@rakazo/contracts";
import { parseModelOptionKey } from "@rakazo/core";
import { thinkingLevelLabel } from "@rakazo/i18n/thinking-level";
import { Button, Field, FieldLabel, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { useQuerySpaceId, useSave, useSpaceQueries } from "../../../lib/query/query";
import { withQueryDeadline } from "../../../lib/query/query-deadline";
import { createSpaceRpc, rpcForSpace } from "../../../lib/query/rpc";
import { ChatModelPicker } from "../chat/chat-model-picker";
import type { ModelRow } from "./bot-settings-sections";
import { ModelThinkingRow } from "./bot-settings-sections";

const CONNECTION_LOOKUP_TIMEOUT_MS = 8_000;

export function SharedProviderModelPicker({
  botId,
  viewerId,
  followDefault,
  ...model
}: ComponentProps<typeof ModelRow> & {
  botId: string;
  viewerId?: string;
  followDefault?: { key: string; provider: string; modelId: string; credentialId: string | null };
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const input = { botId, picker: true as const };
  const options = queries.bots.listProviderSeats.queryOptions({ input });
  const spaceId = useQuerySpaceId();
  const rpc = spaceId === null ? createSpaceRpc(null) : rpcForSpace(spaceId);
  const lookup = useQuery({
    ...options,
    retry: false,
    queryFn: ({ signal }) =>
      withQueryDeadline(signal, CONNECTION_LOOKUP_TIMEOUT_MS, (requestSignal) =>
        rpc.bots.listProviderSeats(input, { signal: requestSignal }),
      ),
  });
  const unavailable = lookup.isError || lookup.isPaused;
  // A failed refresh must not leave cached shared choices or the clear action selectable.
  const data = unavailable ? undefined : lookup.data;
  const save = useSave({
    save: (
      choice:
        | { connectionId: string; modelId: string; thinkingLevel?: ThinkingLevel | null }
        | { provider: string; modelId: string; credentialId: string | null }
        | null,
      client,
    ) =>
      client.bots.setProviderSeat(
        choice === null
          ? { ...input, action: "clear" }
          : "provider" in choice
            ? { ...input, action: "followDefault", ...choice }
            : choice.thinkingLevel === undefined
              ? {
                  ...input,
                  action: "select",
                  connectionId: choice.connectionId,
                  modelId: choice.modelId,
                }
              : { ...input, action: "setThinking", ...choice, thinkingLevel: choice.thinkingLevel },
      ),
    stale: [options.queryKey, queries.bots.list.key()],
    failed: t`Could not change the provider connection`,
  });
  const editable = Boolean(data) && !lookup.isFetching && !save.pending;
  const original = "original";
  const selected = data?.seats.find((seat) => seat.id === data.selectedConnectionId);
  const seats = data?.seats ?? [];
  const connectionGroups = seats.map((seat) => ({
    seat,
    heading: `${seat.destination ?? seat.provider} — ${seat.label} (${seat.ownerName})`,
  }));
  const shared = connectionGroups.flatMap(({ seat, heading }) => {
    if (!seat.destination) return [];
    const group = connectionGroups.some(
      (other) => other.seat.id !== seat.id && other.heading === heading,
    )
      ? `${heading} (${seat.id})`
      : heading;
    return (seat.models ?? []).map((entry) => ({
      key: JSON.stringify([seat.id, entry.id]),
      label: `${entry.label} — ${group}`,
      title: entry.label,
      providerLabel: group,
      connectionId: seat.id,
      provider: canonicalPiProviderId(seat.provider),
      modelId: entry.id,
      thinkingLevels: entry.thinkingLevels ?? [],
    }));
  });
  const sharedChoice = shared.find(
    (entry) =>
      entry.connectionId === data?.selectedConnectionId && entry.modelId === data?.selectedModelId,
  );
  const active = Boolean(data?.selectedConnectionId);
  const ownSharedIds = new Set(
    seats.filter((seat) => seat.ownerId === viewerId).map(({ id }) => id),
  );
  const accountChoiceIsShared = (key: string) => {
    const parsed = parseModelOptionKey(key);
    if (!parsed) return false;
    return shared.some(
      (entry) =>
        entry.modelId === parsed.modelId &&
        entry.provider === canonicalPiProviderId(parsed.provider) &&
        (parsed.credentialId
          ? entry.connectionId === parsed.credentialId
          : ownSharedIds.has(entry.connectionId)),
    );
  };
  const account = model.choices
    .filter((choice) => !accountChoiceIsShared(choice.key))
    .map((choice) => ({ ...choice, key: `account:${choice.key}` }));
  // Restore the exact original settings without writing a personal model override. In
  // particular, a deployment model may be runnable without a personal credential.
  const originalModel = model.choices.find((choice) => choice.key === model.value);
  const restoreLabel = originalModel
    ? t`Restore ${originalModel.label}`
    : t`Use original model settings`;
  const originalChoice = {
    ...originalModel,
    key: original,
    label: restoreLabel,
    title: restoreLabel,
  };
  const defaultChoice =
    followDefault && model.choices.find((choice) => choice.key === followDefault.key);
  const restoreChoices = [originalChoice];
  if (defaultChoice && defaultChoice.key !== model.value) {
    const label = t`Follow default: ${defaultChoice.label}`;
    restoreChoices.push({ ...defaultChoice, key: "followDefault", label, title: label });
  }
  const choices = [...(active ? restoreChoices : account), ...shared];
  const value = active ? (sharedChoice?.key ?? "") : `account:${model.value}`;
  return (
    <>
      <div ref={model.containerRef}>
        <ChatModelPicker
          id={`${model.ids}-model`}
          choices={editable ? choices : []}
          value={value}
          selectedLabel={
            unavailable
              ? t`Provider connections unavailable`
              : !data
                ? t`Checking provider connections`
                : active && !sharedChoice
                  ? (data.selectedModelId ?? t`Saved shared model`)
                  : !active && accountChoiceIsShared(model.value)
                    ? model.choices.find((choice) => choice.key === model.value)?.label
                    : choices.find((choice) => choice.key === value)?.label
          }
          disabled={!editable}
          onChange={(key) => {
            if (!editable) return;
            if (key === original && active) return void save.run(null);
            if (key === "followDefault" && active && defaultChoice && followDefault) {
              const { provider, modelId, credentialId } = followDefault;
              return void save.run({ provider, modelId, credentialId });
            }
            const choice = shared.find((entry) => entry.key === key);
            if (choice)
              return void save.run({ connectionId: choice.connectionId, modelId: choice.modelId });
            if (!active && key.startsWith("account:"))
              model.onModelChange(key.slice("account:".length));
          }}
        />
      </div>
      {editable && !active && model.thinkingOptions.length ? (
        <ModelThinkingRow {...model} />
      ) : editable && active && sharedChoice?.thinkingLevels.length ? (
        <Field orientation="horizontal" className="min-h-12 justify-between gap-3">
          <FieldLabel htmlFor={`${model.ids}-thinking`} className="font-normal text-foreground">
            <Trans>Thinking</Trans>
          </FieldLabel>
          <OptionSelect
            id={`${model.ids}-thinking`}
            className="w-fit max-w-2/3"
            value={data?.selectedThinkingLevel ?? "default"}
            onValueChange={(value) => {
              const parsed = ThinkingLevelSchema.safeParse(value);
              if (
                value !== "default" &&
                (!parsed.success || !sharedChoice.thinkingLevels.includes(parsed.data))
              )
                return;
              void save.run({
                connectionId: sharedChoice.connectionId,
                modelId: sharedChoice.modelId,
                thinkingLevel: parsed.data ?? null,
              });
            }}
            options={[
              { value: "default", label: t`Connection default` },
              ...sharedChoice.thinkingLevels.map((level) => ({
                value: level,
                label: thinkingLevelLabel(level),
              })),
            ]}
          />
        </Field>
      ) : (
        <div className="flex min-h-12 items-center justify-between gap-3">
          <span>
            <Trans>Thinking</Trans>
          </span>
          <span role="status" className="text-body-sm text-muted-foreground">
            {unavailable
              ? t`Provider connections unavailable`
              : !data || lookup.isFetching
                ? t`Checking provider connections`
                : save.pending
                  ? t`Saving model selection`
                  : active
                    ? t`Thinking controls are unavailable for shared models`
                    : t`No thinking levels available for this model`}
          </span>
        </div>
      )}
      {selected ? (
        <div className="text-body-sm text-muted-foreground">
          <p>
            <Trans>Quota owner: {selected.ownerName}</Trans>
          </p>
          <p>
            <Trans>Destination: {selected.destination ?? t`Destination unavailable`}</Trans>
          </p>
        </div>
      ) : null}
      {active && !sharedChoice ? (
        <p role="alert" className="text-body-sm text-muted-foreground">
          <Trans>
            The saved shared model is not listed. Choose a supported replacement or restore the
            original model settings.
          </Trans>
        </p>
      ) : null}
      {unavailable ? (
        <Button
          variant="ghost"
          disabled={lookup.isPaused || lookup.isFetching}
          onClick={() => void lookup.refetch()}
        >
          <Trans>Retry loading provider connections</Trans>
        </Button>
      ) : null}
    </>
  );
}
