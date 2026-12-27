import { useLingui } from "@lingui/react/macro";
import type { ComponentProps } from "react";
import { useState } from "react";
import { ModelRow } from "./bot-settings-sections";
import { ProviderSeatSetting } from "./provider-seat-setting";
import { SharedProviderModelPicker } from "./shared-provider-model-picker";

export function BotProviderModelControl({
  botId,
  viewerId,
  open,
  enableLegacy,
  enableUnified,
  canChooseSeat,
  followDefault,
  ...model
}: ComponentProps<typeof ModelRow> & {
  botId: string;
  viewerId?: string;
  open: boolean;
  enableLegacy: boolean;
  enableUnified: boolean;
  canChooseSeat: boolean;
  followDefault?: ComponentProps<typeof SharedProviderModelPicker>["followDefault"];
}) {
  const { t } = useLingui();
  const [sharedSeatActive, reportSharedSeat] = useState<boolean>();
  if (open && enableLegacy && enableUnified && !model.locked && canChooseSeat) {
    return (
      <SharedProviderModelPicker
        {...model}
        botId={botId}
        viewerId={viewerId}
        followDefault={followDefault}
      />
    );
  }
  return (
    <>
      <ModelRow
        {...model}
        locked={
          model.locked ??
          (open && enableLegacy && sharedSeatActive !== false
            ? t`Checking provider connection`
            : sharedSeatActive
              ? t`Shared provider connection active`
              : undefined)
        }
      />
      {open && enableLegacy && !model.locked && canChooseSeat ? (
        <ProviderSeatSetting botId={botId} onActiveChange={reportSharedSeat} />
      ) : null}
    </>
  );
}
