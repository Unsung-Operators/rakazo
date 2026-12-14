import { useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { splitSubThreads, subThreadName } from "@rakazo/core";
import { useLocalSearchParams, useRouter } from "expo-router";
import { ScrollView } from "react-native";
import {
  SettingsGroup,
  SettingsLabel,
  SettingsRow,
} from "../../components/settings/settings-group";
import { LoadFailure } from "../../components/ui/load-failure";
import { LoadingIndicator } from "../../components/ui/loading-indicator";
import { useSideInsets } from "../../lib/layout/side-insets";
import { native } from "../../lib/native/native";
import { useSubThreads } from "../../lib/threads/sub-threads";

/** A bot's threads: open ones first, closed ones below. */
export default function SubThreads() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const { botId = "", name } = useLocalSearchParams<{ botId?: string; name?: string }>();
  const { threads, failed, retry } = useSubThreads(botId);
  const open = (thread: SubThreadView) =>
    router.push({
      pathname: "/thread",
      params: { botId, subThreadId: thread.threadId, ...(name ? { name } : {}) },
    });
  const row = (thread: SubThreadView) => (
    <SettingsRow
      key={thread.threadId}
      accessibilityRole="button"
      title={subThreadName(thread) ?? t`Untitled thread`}
      value={
        thread.runState === "running"
          ? t`Running · ${thread.messageCount}`
          : thread.runState === "queued"
            ? t`Queued · ${thread.messageCount}`
            : String(thread.messageCount)
      }
      chevron="right"
      onPress={() => open(thread)}
    />
  );
  const split = threads ? splitSubThreads(threads) : null;
  return (
    <ScrollView
      style={[{ flex: 1, backgroundColor: native.groupedPage }, sideInsets]}
      contentContainerStyle={{ padding: 24, gap: 18 }}
      contentInsetAdjustmentBehavior="automatic"
    >
      {!split ? (
        failed ? (
          <LoadFailure
            message={t`Could not load threads`}
            actionLabel={t`Try again`}
            onRetry={retry}
          />
        ) : (
          <LoadingIndicator />
        )
      ) : split.open.length === 0 && split.closed.length === 0 ? (
        <SettingsGroup>
          <SettingsRow title={t`No threads yet`} dimmed />
        </SettingsGroup>
      ) : (
        <>
          {split.open.length > 0 ? <SettingsGroup>{split.open.map(row)}</SettingsGroup> : null}
          {split.closed.length > 0 ? (
            <>
              <SettingsLabel>{t`Closed`}</SettingsLabel>
              <SettingsGroup>{split.closed.map(row)}</SettingsGroup>
            </>
          ) : null}
        </>
      )}
    </ScrollView>
  );
}
