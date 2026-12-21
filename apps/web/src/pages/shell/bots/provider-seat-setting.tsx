import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";

export function ProviderSeatSetting({ botId }: { botId: string }) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const input = { botId };
  const options = queries.bots.listProviderSeats.queryOptions({ input });
  const { data, isError, refetch } = useQuery(options);
  const [draft, setDraft] = useState<{ connectionId: string; modelId: string }>();
  const save = useSave({
    save: (choice: { connectionId: string; modelId: string } | null, client) =>
      client.bots.setProviderSeat(
        choice ? { botId, action: "select", ...choice } : { botId, action: "clear" },
      ),
    stale: [options.queryKey, queries.bots.list.key()],
    onSaved: () => setDraft(undefined),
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
  const seatDescription = (seat: (typeof data.seats)[number]) =>
    `${seat.label} · ${seat.provider} · ${seat.ownerName} · ${seat.destination ?? t`Destination unavailable`}`;
  return (
    <div className="space-y-2 px-3 py-2 text-body-sm">
      <p>
        {selected ? (
          <Trans>
            Current connection: {seatDescription(selected)} · {data.selectedModelId}
          </Trans>
        ) : data.selectedConnectionId ? (
          <span role="alert">
            <Trans>
              The saved connection is unavailable. Select a replacement connection and model.
            </Trans>
          </span>
        ) : (
          <Trans>No space provider connection selected</Trans>
        )}
      </p>
      <p className="text-muted-foreground">
        <Trans>
          This connection sets the destination and quota owner for the bot, including its routines.
        </Trans>
      </p>
      <label htmlFor={`${id}-seat`}>
        <Trans>Provider connection</Trans>
      </label>
      <select
        id={`${id}-seat`}
        className="block w-full rounded border bg-background p-1"
        disabled={save.pending}
        value={connectionId}
        onChange={(event) => setDraft({ connectionId: event.target.value, modelId: "" })}
      >
        <option value="">
          <Trans>Choose a connection</Trans>
        </option>
        {data.seats.map((seat) => (
          <option key={seat.id} value={seat.id} disabled={!seat.destination}>
            {seatDescription(seat)} · {seat.id.slice(-8)}
          </option>
        ))}
      </select>
      <label htmlFor={`${id}-model`}>
        <Trans>Model ID</Trans>
      </label>
      <input
        id={`${id}-model`}
        className="block w-full rounded border bg-background p-1"
        value={modelId}
        disabled={!candidate || save.pending}
        maxLength={512}
        onChange={(event) => setDraft({ connectionId, modelId: event.target.value })}
      />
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
