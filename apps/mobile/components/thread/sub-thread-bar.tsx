import { useLingui } from "@lingui/react/macro";
import { subThreadName } from "@rakazo/core";
import { useRouter } from "expo-router";
import { useState } from "react";
import type { LayoutChangeEvent } from "react-native";
import { Alert, TextInput, View } from "react-native";
import { errorText } from "../../lib/api/user-error";
import { useMobileTokens } from "../../lib/native/native";
import { chatScreenParams } from "../../lib/thread/chat-target";
import { useSubThread, useSubThreadActions } from "../../lib/threads/sub-threads";
import { NativeActionButton } from "../native/native-action-button";

/**
 * Above a thread shown on the chat screen: the way back to the main chat, the thread's title
 * (renamed in place) and its close or reopen button. The messages, composer and actions
 * under it are the chat's own.
 */
export function SubThreadBar({
  botId,
  subThreadId,
  name: botName,
  top,
  onHeight,
}: {
  botId: string;
  /** The bot's name, passed on when going back to its main chat. */
  name?: string | undefined;
  subThreadId: string;
  /** Where the bar starts: below the floating header. */
  top: number;
  onHeight: (height: number) => void;
}) {
  const { t } = useLingui();
  const tokens = useMobileTokens();
  const router = useRouter();
  const { thread, staleKeys } = useSubThread(botId, subThreadId);
  const [title, setTitle] = useState<string | null>(null);
  const { rename, toggle } = useSubThreadActions(
    subThreadId,
    Boolean(thread?.closedAt),
    staleKeys,
    {
      rename: {
        onSaved: () => setTitle(null),
        onFailed: (error) => Alert.alert(t`Could not rename`, errorText(error)),
      },
      toggle: {
        onFailed: (error) => Alert.alert(t`Could not update the thread`, errorText(error)),
      },
    },
  );
  const name = thread ? (subThreadName(thread) ?? "") : "";
  // An unnamed thread still shows a title, so you can tell you are in a thread.
  const shownTitle = title ?? (name || t`Untitled thread`);
  return (
    <View
      onLayout={(event: LayoutChangeEvent) => onHeight(event.nativeEvent.layout.height)}
      style={{
        position: "absolute",
        top,
        left: 0,
        right: 0,
        zIndex: 2,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 6,
        backgroundColor: tokens.background,
      }}
    >
      <NativeActionButton
        label={t`← Main chat`}
        variant="text"
        prominence="secondary"
        onPress={() =>
          router.dismissTo({ pathname: "/thread", params: chatScreenParams(botId, botName) })
        }
      />
      <TextInput
        accessibilityLabel={t`Thread title`}
        value={shownTitle}
        placeholder={t`Untitled thread`}
        editable={Boolean(thread) && !rename.pending}
        onChangeText={setTitle}
        onEndEditing={() => {
          const next = shownTitle.trim();
          if (next && next !== name && next !== t`Untitled thread`) rename.run(next);
          else setTitle(null);
        }}
        style={{ flex: 1, color: tokens.foreground, fontSize: 16, fontWeight: "600" }}
      />
      <NativeActionButton
        label={t`Threads`}
        variant="text"
        prominence="secondary"
        onPress={() =>
          router.push({
            pathname: "/sub-threads",
            params: { ...chatScreenParams(botId, botName), activeSubThreadId: subThreadId },
          })
        }
      />
      <NativeActionButton
        label={thread?.closedAt ? t`Reopen` : t`Close thread`}
        variant="text"
        prominence="secondary"
        busy={toggle.pending}
        disabled={!thread}
        onPress={() => toggle.run()}
      />
    </View>
  );
}
