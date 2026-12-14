import { Trans, useLingui } from "@lingui/react/macro";
import type { Bot } from "@rakazo/contracts";
import { Field, FieldLabel, OptionSelect, toast } from "@rakazo/ui-web";
import { useId } from "react";
import { useSave, useSpaceQueries } from "../../../lib/query/query";
import { errorText } from "../../../lib/query/user-error";

const UNLIMITED = "unlimited";
const CHOICES = [1, 2, 3, 4, 6, 8, 16];

/** How many of the bot's threads may run at once. Unlimited is how bots have always worked. */
export function ParallelThreadsSetting({
  bot,
  disabled,
}: {
  bot: Pick<Bot, "id" | "maxParallelThreads">;
  disabled?: boolean;
}) {
  const { t } = useLingui();
  const id = useId();
  const queries = useSpaceQueries();
  const save = useSave({
    save: (value: number | null, client) =>
      client.bots.update({ botId: bot.id, maxParallelThreads: value }),
    stale: () => [queries.bots.list.key()],
    onFailed: (error: Error) => toast.error(errorText(error, t`Could not save parallel threads`)),
  });
  const saved = bot.maxParallelThreads;
  const shown = save.pending ? save.input : saved;
  const numbers =
    shown && !CHOICES.includes(shown) ? [...CHOICES, shown].sort((a, b) => a - b) : CHOICES;
  return (
    <div className="py-2">
      <Field orientation="horizontal" className="min-h-10 justify-between gap-3">
        <FieldLabel htmlFor={id} className="font-normal text-foreground">
          <Trans>Parallel threads</Trans>
        </FieldLabel>
        <OptionSelect
          id={id}
          className="w-fit max-w-2/3"
          value={shown === null || shown === undefined ? UNLIMITED : String(shown)}
          disabled={disabled}
          onValueChange={(next) => save.run(next === UNLIMITED ? null : Number(next))}
          options={[
            { value: UNLIMITED, label: t`Unlimited` },
            ...numbers.map((n) => ({ value: String(n), label: String(n) })),
          ]}
        />
      </Field>
      <p className="text-body-sm text-muted-foreground">
        <Trans>
          Threads over the limit wait their turn. Each thread still runs one step at a time.
        </Trans>
      </p>
    </div>
  );
}
