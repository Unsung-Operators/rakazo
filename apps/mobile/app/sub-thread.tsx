import { useLingui } from "@lingui/react/macro";
import { copyableMessageText, subThreadName } from "@rakazo/core";
import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Alert, ScrollView, Text, TextInput, View } from "react-native";
import { NativeActionButton } from "../components/native/native-action-button";
import { LoadFailure } from "../components/ui/load-failure";
import { LoadingIndicator } from "../components/ui/loading-indicator";
import { errorText } from "../lib/api/user-error";
import { useSideInsets } from "../lib/layout/side-insets";
import { native, useMobileTokens } from "../lib/native/native";
import { useSave } from "../lib/query/query";
import { useSubThreadMessages } from "../lib/threads/sub-threads";

/** One thread: its messages, a box to send into it, and rename and close or reopen. */
export default function SubThread() {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const sideInsets = useSideInsets();
  const { botId = "", threadId = "" } = useLocalSearchParams<{
    botId?: string;
    threadId?: string;
  }>();
  const { thread, messages, loaded, failed, retry, staleKeys } = useSubThreadMessages(
    botId,
    threadId,
  );
  const [draft, setDraft] = useState("");
  const [title, setTitle] = useState<string | null>(null);
  const send = useSave<string>({
    save: (text, rpc) => rpc("threads/send", { botId, subThreadId: threadId, text }),
    stale: staleKeys,
    onSaved: () => setDraft(""),
    onFailed: (error) => Alert.alert(t`Could not send`, errorText(error)),
  });
  const rename = useSave<string>({
    save: (next, rpc) => rpc("subThreads/rename", { threadId, title: next }),
    stale: staleKeys,
    onSaved: () => setTitle(null),
    onFailed: (error) => Alert.alert(t`Could not rename`, errorText(error)),
  });
  const toggle = useSave<void>({
    save: (_input, rpc) =>
      rpc(thread?.closedAt ? "subThreads/reopen" : "subThreads/close", { threadId }),
    stale: staleKeys,
    onFailed: (error) => Alert.alert(t`Could not update the thread`, errorText(error)),
  });
  if (!loaded || !thread) {
    return failed ? (
      <LoadFailure message={t`Could not load thread`} actionLabel={t`Try again`} onRetry={retry} />
    ) : (
      <LoadingIndicator />
    );
  }
  const name = subThreadName(thread) ?? "";
  const shownTitle = title ?? name;
  const canSend = draft.trim().length > 0 && !send.pending;
  return (
    <ScrollView
      style={[{ flex: 1, backgroundColor: native.groupedPage }, sideInsets]}
      contentContainerStyle={{ padding: 24, gap: 14 }}
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
    >
      <TextInput
        accessibilityLabel={t`Thread title`}
        value={shownTitle}
        placeholder={t`Untitled thread`}
        editable={!rename.pending}
        onChangeText={setTitle}
        onEndEditing={() => {
          const next = shownTitle.trim();
          if (next && next !== name) rename.run(next);
          else setTitle(null);
        }}
        style={{ color: tokens.foreground, fontSize: 20, fontWeight: "600" }}
      />
      <NativeActionButton
        label={thread.closedAt ? t`Reopen thread` : t`Close thread`}
        variant="text"
        prominence="secondary"
        busy={toggle.pending}
        onPress={() => toggle.run()}
      />
      {messages.map((message) => {
        const text = copyableMessageText(message);
        if (!text) return null;
        const mine = message.role === "user";
        return (
          <View
            key={message.id}
            style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "88%" }}
          >
            <Text style={{ color: tokens.foreground, fontSize: 16 }}>{text}</Text>
          </View>
        );
      })}
      <TextInput
        accessibilityLabel={t`Message in this thread`}
        value={draft}
        multiline
        onChangeText={setDraft}
        placeholder={t`Message`}
        style={{ color: tokens.foreground, fontSize: 16, minHeight: 44 }}
      />
      <NativeActionButton
        label={t`Send`}
        busy={send.pending}
        disabled={!canSend}
        onPress={() => send.run(draft.trim())}
      />
    </ScrollView>
  );
}
