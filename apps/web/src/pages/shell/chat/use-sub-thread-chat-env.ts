import { useMemo } from "react";
import type { SubThreadChatEnv } from "./sub-thread-chat";

type Transcript = SubThreadChatEnv["transcript"];
type Roster = Pick<
  SubThreadChatEnv,
  "bot" | "bots" | "archivedBots" | "streamReplies" | "openSettings"
>;
type Handlers = Pick<Transcript, "onOpenBot" | "onBotChanged"> & {
  computer: Pick<Transcript, "onOpenComputer" | "onReleaseComputer">;
};
type Voice = Pick<Transcript, "speakingMessageId" | "callHoldsSpeaker"> & {
  voiceStatus: { ready?: boolean } | null | undefined;
  speakMessage: Transcript["onSpeak"];
};

/** What the shell lends a thread shown in place of the main chat. */
export function useSubThreadChatEnv(
  roster: Roster,
  handlers: Handlers,
  voice: Voice,
): SubThreadChatEnv {
  const { bot, bots, archivedBots, streamReplies, openSettings } = roster;
  const { onOpenBot, onBotChanged, computer } = handlers;
  const { voiceStatus, speakingMessageId, callHoldsSpeaker, speakMessage: speak } = voice;
  const ready = voiceStatus?.ready === true;
  return useMemo(
    () => ({
      bot,
      bots,
      archivedBots,
      streamReplies,
      openSettings,
      transcript: {
        onOpenBot,
        onBotChanged,
        onOpenComputer: computer.onOpenComputer,
        onReleaseComputer: computer.onReleaseComputer,
        voiceReady: ready,
        speakingMessageId,
        callHoldsSpeaker,
        onSpeak: speak,
      },
    }),
    [
      bot,
      bots,
      archivedBots,
      streamReplies,
      openSettings,
      onOpenBot,
      onBotChanged,
      computer,
      ready,
      speakingMessageId,
      callHoldsSpeaker,
      speak,
    ],
  );
}
