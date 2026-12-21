import { Trans, useLingui } from "@lingui/react/macro";
import { Button, Field, FieldLabel, Input, OptionSelect } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";

export function ProviderSeatSetting({
  botId,
  onActiveChange,
}: {
  botId: string;
  onActiveChange: (active: boolean) => void;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const input = { botId };
  const options = queries.bots.listProviderSeats.queryOptions({ input });
  const { data, isError, refetch } = useQuery(options);
  const [draft, setDraft] = useState<{ connectionId: string; modelId: string }>();
  useEffect(() => {
    if (data) onActiveChange(Boolean(data.selectedConnectionId));
  }, [data, onActiveChange]);
  const save = useSave({
    save: (choice: { connectionId: string; modelId: string } | null, client) =>
      client.bots.setProviderSeat(
        choice ? { botId, action: "select", ...choice } : { botId, action: "clear" },
      ),
    stale: [options.queryKey, queries.bots.list.key()],
    onSaved: (_saved, choice) => {
      setDraft(undefined);
      onActiveChange(Boolean(choice));
    },
    failed: t`Could not change the provider connection`,
  });
  if (!data) {
    if (!isError) return null;
    return (
      <Button type="button" variant="ghost" onClick={() => void refetch()}>
        <Trans>Retry loading provider connections</Trans>
      </Button>
    );
  }
  const selected = data.seats.find((seat) => seat.id === data.selectedConnectionId);
  const connectionId = draft?.connectionId ?? selected?.id ?? "";
  const modelId = draft?.modelId ?? data.selectedModelId ?? "";
  const candidate = data.seats.find((seat) => seat.id === connectionId);
  const connectionLabel = (seat: (typeof data.seats)[number]) =>
    `${seat.label} (${seat.id.slice(-8)})`;
  return (
    <div className="space-y-3 px-3 py-2">
      {selected ? (
        <div className="text-body-sm">
          <p>
            <Trans>Current connection: {connectionLabel(selected)}</Trans>
          </p>
          <div className="text-muted-foreground">
            <p>
              <Trans>Provider: {selected.provider}</Trans>
            </p>
            <p>
              <Trans>Quota owner: {selected.ownerName}</Trans>
            </p>
            <p>
              <Trans>Destination: {selected.destination ?? t`Destination unavailable`}</Trans>
            </p>
            <p>
              <Trans>Model ID: {data.selectedModelId ?? t`Not set`}</Trans>
            </p>
          </div>
        </div>
      ) : data.selectedConnectionId ? (
        <p role="alert" className="text-body-sm text-muted-foreground">
          {data.selectedSeatStatus === "owner_departed" ? (
            <Trans>
              The connection owner left this space. New runs use this bot’s account model only when
              that model is available. If it is unavailable, select a replacement connection or use
              original model settings. In-progress runs remain pinned and will not switch
              connections.
            </Trans>
          ) : (
            <Trans>
              The saved connection is unavailable. New and resumed runs are blocked until you select
              a replacement connection or clear the shared connection.
            </Trans>
          )}
        </p>
      ) : (
        <p className="text-body-sm text-muted-foreground">
          <Trans>No space provider connection selected</Trans>
        </p>
      )}
      <p className="text-body-sm text-muted-foreground">
        <Trans>
          This connection sets the destination and quota owner for the bot, including its routines.
        </Trans>
      </p>
      <Field>
        <FieldLabel htmlFor={`${id}-seat`}>
          <Trans>Space provider connection</Trans>
        </FieldLabel>
        <OptionSelect
          id={`${id}-seat`}
          value={connectionId || null}
          placeholder={t`Use original model settings`}
          disabled={save.pending}
          onValueChange={(value) => setDraft({ connectionId: value, modelId: "" })}
          options={data.seats.map((seat) => ({
            value: seat.id,
            label: connectionLabel(seat),
            disabled: !seat.destination,
          }))}
        />
      </Field>
      {candidate ? (
        <div className="text-body-sm text-muted-foreground">
          <p>
            <Trans>Provider: {candidate.provider}</Trans>
          </p>
          <p>
            <Trans>Quota owner: {candidate.ownerName}</Trans>
          </p>
          <p>
            <Trans>Destination: {candidate.destination ?? t`Destination unavailable`}</Trans>
          </p>
        </div>
      ) : null}
      {candidate ? (
        <Field>
          <FieldLabel htmlFor={`${id}-model`}>
            <Trans>Model ID</Trans>
          </FieldLabel>
          <Input
            id={`${id}-model`}
            value={modelId}
            disabled={save.pending}
            maxLength={512}
            onChange={(event) => setDraft({ connectionId, modelId: event.target.value })}
          />
        </Field>
      ) : null}
      <div className="flex gap-2">
        <Button
          type="button"
          size="sm"
          disabled={!draft || !candidate?.destination || !modelId.trim() || save.pending}
          onClick={() => save.run({ connectionId, modelId: modelId.trim() })}
        >
          <Trans>Save connection</Trans>
        </Button>
        {data.selectedConnectionId ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={save.pending}
            onClick={() => save.run(null)}
          >
            <Trans>Use original model settings</Trans>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
