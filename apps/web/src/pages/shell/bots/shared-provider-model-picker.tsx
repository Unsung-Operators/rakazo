import { Trans, useLingui } from "@lingui/react/macro";
import { canonicalPiProviderId } from "@rakazo/contracts";
import { parseModelOptionKey } from "@rakazo/core";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import type { ComponentProps } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { ChatModelPicker } from "../chat/chat-model-picker";
import type { ModelRow } from "./bot-settings-sections";
import { ModelThinkingRow } from "./bot-settings-sections";

export function SharedProviderModelPicker({
  botId,
  viewerId,
  ...model
}: ComponentProps<typeof ModelRow> & {
  botId: string;
  viewerId?: string;
}) {
  const { t } = useLingui();
  const queries = useSpaceQueries();
  const input = { botId, picker: true as const };
  const options = queries.bots.listProviderSeats.queryOptions({ input });
  const { data, isError, refetch } = useQuery(options);
  const save = useSave({
    save: (choice: { connectionId: string; modelId: string } | null, client) =>
      client.bots.setProviderSeat(
        choice ? { ...input, action: "select", ...choice } : { ...input, action: "clear" },
      ),
    stale: [options.queryKey, queries.bots.list.key()],
    failed: t`Could not change the provider connection`,
  });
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
  // Clearing a seat never writes an account model or changes the previous account settings.
  const choices = [
    ...(active ? [{ key: original, label: t`Use original model settings` }] : account),
    ...shared,
  ];
  return (
    <>
      <div ref={model.containerRef}>
        <ChatModelPicker
          id={`${model.ids}-model`}
          choices={choices}
          value={active ? (sharedChoice?.key ?? "") : `account:${model.value}`}
          selectedLabel={
            !data
              ? t`Checking provider connections`
              : active && !sharedChoice
                ? (data.selectedModelId ?? t`Saved shared model`)
                : !active && accountChoiceIsShared(model.value)
                  ? model.choices.find((choice) => choice.key === model.value)?.label
                  : undefined
          }
          disabled={!data || save.pending}
          onChange={(key) => {
            if (key === original && active) return void save.run(null);
            const choice = shared.find((entry) => entry.key === key);
            if (choice)
              return void save.run({ connectionId: choice.connectionId, modelId: choice.modelId });
            if (!active && key.startsWith("account:"))
              model.onModelChange(key.slice("account:".length));
          }}
        />
      </div>
      {data && !active ? <ModelThinkingRow {...model} /> : null}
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
      {isError ? (
        <Button variant="ghost" onClick={() => void refetch()}>
          <Trans>Retry loading provider connections</Trans>
        </Button>
      ) : null}
    </>
  );
}
