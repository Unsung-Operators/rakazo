import { useLingui } from "@lingui/react/macro";
import type { SubThreadView } from "@rakazo/contracts";
import { orderOpenSubThreads, splitSubThreads, subThreadName } from "@rakazo/core";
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
import { chatScreenParams } from "../../lib/thread/chat-target";
import { useSubThreads } from "../../lib/threads/sub-threads";

/** A bot's threads: open ones first, closed ones below. */
export default function SubThreads() {
  const { t } = useLingui();
  const router = useRouter();
  const sideInsets = useSideInsets();
  const {
    botId = "",
    name,
    activeSubThreadId,
  } = useLocalSearchParams<{ botId?: string; name?: string; activeSubThreadId?: string }>();
  const { threads, failed, retry } = useSubThreads(botId);
  // The chat screen beneath switches in place, so main chat and threads share one screen.
  const open = (thread: SubThreadView) =>
    router.dismissTo({
      pathname: "/thread",
      params: chatScreenParams(botId, name, thread.threadId),
    });
  const openMain = () =>
    router.dismissTo({ pathname: "/thread", params: chatScreenParams(botId, name) });
  const row = (thread: SubThreadView) => (
    <SettingsRow
      key={thread.threadId}
      accessibilityRole="button"
      title={subThreadName(thread) ?? t`Untitled thread`}
      value={
        thread.runState === "running"
          ? `${t`Running`} ${thread.messageCount}`
          : thread.runState === "queued"
            ? `${t`Queued`} ${thread.messageCount}`
            : String(thread.messageCount)
      }
      chevron={thread.threadId === activeSubThreadId ? undefined : "right"}
      {...(thread.threadId === activeSubThreadId
        ? { value: `✓ ${thread.messageCount}`, accessibilityState: { selected: true } }
        : {})}
      onPress={() => open(thread)}
    />
  );
  const mainRow = (
    <SettingsRow
      accessibilityRole="button"
      title={t`Main chat`}
      value={activeSubThreadId ? undefined : "✓"}
      {...(activeSubThreadId ? {} : { accessibilityState: { selected: true } })}
      chevron={activeSubThreadId ? "right" : undefined}
      onPress={openMain}
    />
  );
  const split = threads
    ? { open: orderOpenSubThreads(threads), closed: splitSubThreads(threads).closed }
    : null;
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
          {mainRow}
          <SettingsRow title={t`No threads yet`} dimmed />
        </SettingsGroup>
      ) : (
        <>
          <SettingsGroup>{mainRow}</SettingsGroup>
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
