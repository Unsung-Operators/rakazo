import { useLingui } from "@lingui/react/macro";
import type {
  Bot,
  LoginFieldInput,
  MessageReaction,
  SubThreadView,
  ThreadMessage,
} from "@rakazo/contracts";
import { MAX_REPLY_QUOTES } from "@rakazo/contracts";
import { canRetryRun, chatUserBubbleColors, messageAuthorName, newClientId } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging/best-effort";
import { Spinner, toast } from "@rakazo/ui-web";
import type { ComponentProps, ReactNode } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { authClient } from "../../../lib/auth/auth";
import { toolActivityPreference } from "../../../lib/chat/tool-activity-preference";
import { composerEnterToSendPreference } from "../../../lib/composer/composer-enter-to-send-pref";
import { useSave } from "../../../lib/query/query";
import { useSpaceRpc } from "../../../lib/query/space-rpc";
import { threadRunError } from "../../../lib/query/thread-events";
import { errorText } from "../../../lib/query/user-error";
import { Composer } from "../composer/composer";
import type { ArmedQuote } from "../composer/use-composer-actions";
import type { SettingsSection } from "../shell-overlay-url";
import { SubThreadBar } from "./sub-thread-view";
import { Transcript } from "./transcript";
import { useSubThreadSync } from "./use-sub-thread-sync";
import { useTranscriptView } from "./use-transcript-view";

type TranscriptProps = ComponentProps<typeof Transcript>;

/** What the shell lends a thread so it can be shown as a chat. */
export type SubThreadChatEnv = {
  bot: Bot | undefined;
  bots: Bot[];
  archivedBots: Bot[];
  streamReplies: boolean;
  openSettings: (section: SettingsSection) => void;
  /** The transcript behaviour that is the same in every chat. */
  transcript: Pick<
    TranscriptProps,
    | "onOpenBot"
    | "onBotChanged"
    | "onOpenComputer"
    | "onReleaseComputer"
    | "voiceReady"
    | "speakingMessageId"
    | "callHoldsSpeaker"
    | "onSpeak"
  >;
};

type Slots = { body: ReactNode; composer: ReactNode };

const SubThreadSlotsContext = createContext<Slots | null>(null);

/** The open chat's transcript area: the thread when one is open, else what the shell shows. */
export function ChatBodySlot({ children }: { children: ReactNode }) {
  const slots = useContext(SubThreadSlotsContext);
  return slots ? slots.body : children;
}

/** The open chat's composer: the thread's when one is open, else what the shell shows. */
export function ChatComposerSlot({ children }: { children: ReactNode }) {
  const slots = useContext(SubThreadSlotsContext);
  return slots ? slots.composer : children;
}

/**
 * Runs a thread as a chat of its own (snapshot, stream, replies, quotes, stop and retry) and
 * hands its transcript and composer to the slots above. It is always mounted and idle while no
 * thread is open, so the main chat under it keeps its state.
 */
export function SubThreadChatHost({
  botId,
  thread,
  quote,
  env,
  listKey,
  onBack,
  children,
}: {
  botId: string | undefined;
  thread: SubThreadView | undefined;
  quote?: string;
  env: SubThreadChatEnv | undefined;
  listKey: readonly unknown[];
  onBack: () => void;
  children: ReactNode;
}) {
  const { t } = useLingui();
  const rpc = useSpaceRpc();
  const meId = authClient.useSession().data?.user.id;
  const enterToSend = composerEnterToSendPreference.use();
  const showToolActivity = toolActivityPreference.use();
  const userBubble = useMemo(
    () => (env?.bot ? chatUserBubbleColors(env.bot.color, env.bot.id) : undefined),
    [env?.bot],
  );
  const subThreadId = thread?.threadId;
  const sync = useSubThreadSync({ botId, subThreadId, streamReplies: env?.streamReplies ?? true });
  const { snapshot, refresh } = sync;
  const view = useTranscriptView({
    snapshot,
    inGroup: false,
    groupId: undefined,
    active: env?.bot,
    activeGroup: undefined,
    bots: env?.bots ?? [],
    archivedBots: env?.archivedBots ?? [],
    meId,
  });
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollRequest, setScrollRequest] = useState<{ messageId: string; nonce: number } | null>(
    null,
  );
  const [followRequest, setFollowRequest] = useState(0);
  const [replyTarget, setReplyTarget] = useState<ThreadMessage | null>(null);
  const [replyQuotes, setReplyQuotes] = useState<readonly ArmedQuote[]>([]);
  const [sendError, setSendError] = useState<string | null>(null);
  const [dismissedErrors, setDismissedErrors] = useState<ReadonlySet<string>>(() => new Set());
  const [attachmentNotice, setAttachmentNotice] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [markedUnread, setMarkedUnread] = useState<string>();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const target = useMemo(
    () => (botId && subThreadId ? { botId, subThreadId } : null),
    [botId, subThreadId],
  );

  // Reading the thread's newest messages marks it read, once per new position.
  const readKey = useRef<string | undefined>(undefined);
  const cursor = snapshot?.cursor;
  useEffect(() => {
    if (!target || cursor === undefined || readKey.current === `${target.subThreadId}:${cursor}`)
      return;
    readKey.current = `${target.subThreadId}:${cursor}`;
    void bestEffort("mark a thread read", rpc.threads.markRead(target));
  }, [target, cursor, rpc]);

  const arm = useCallback((quotes: readonly ArmedQuote[]) => {
    setReplyTarget(quotes[0]?.message ?? null);
    setReplyQuotes(quotes);
  }, []);
  const rename = useSave<string>({
    save: (title, client) => client.subThreads.rename({ threadId: subThreadId ?? "", title }),
    stale: [listKey],
    onFailed: (error) => toast.error(errorText(error, t`Could not rename`)),
  });
  const toggle = useSave<void>({
    save: (_input, client) =>
      thread?.closedAt
        ? client.subThreads.reopen({ threadId: subThreadId ?? "" })
        : client.subThreads.close({ threadId: subThreadId ?? "" }),
    stale: [listKey],
    onFailed: (error) => toast.error(errorText(error, t`Could not update the thread`)),
  });

  const slots = useMemo<Slots | null>(() => {
    if (!thread || !env || !target) return null;
    const runError = threadRunError(snapshot, dismissedErrors);
    const displayedRunError = sendError ? null : runError;
    const displayedRunErrorId = displayedRunError ? (snapshot?.run?.id ?? null) : null;
    const reportFailure = (fallback: string) => (error: unknown) =>
      setSendError(errorText(error, fallback));
    const send = async (text: string): Promise<boolean> => {
      setSending(true);
      setSendError(null);
      try {
        await rpc.threads.send({
          ...target,
          clientNonce: newClientId(),
          imageHandling: "confirm",
          text: text.trim() || undefined,
          ...(replyQuotes.length
            ? {
                replyQuotes: replyQuotes.map((quoted) => ({
                  messageId: quoted.message.id,
                  text: quoted.text,
                  comment: quoted.comment,
                })),
              }
            : replyTarget
              ? { replyToMessageId: replyTarget.id }
              : {}),
        });
      } catch (error) {
        setSendError(errorText(error, t`Could not send`));
        return false;
      } finally {
        setSending(false);
      }
      arm([]);
      setFollowRequest((n) => n + 1);
      await bestEffort("re-read the thread", refresh());
      return true;
    };
    const stop = async () => {
      try {
        await rpc.threads.stop(target);
      } catch (error) {
        reportFailure(t`Failed to stop`)(error);
        return;
      }
      await bestEffort("re-read the thread", refresh());
    };
    const failedRunId = displayedRunErrorId;
    const retry =
      failedRunId && canRetryRun(snapshot?.run, meId)
        ? () => {
            setDismissedErrors((ids) => new Set(ids).add(failedRunId));
            void rpc.threads
              .retry({ ...target, runId: failedRunId })
              .then(() => refresh())
              .catch(reportFailure(t`Could not retry`));
          }
        : undefined;
    const answer = async (
      message: ThreadMessage,
      text: string,
      fields?: LoginFieldInput[],
      dismiss?: boolean,
      remember?: false,
    ) => {
      await rpc.threads.answer({
        ...target,
        runId: message.runId ?? "",
        messageId: message.id,
        answer: text,
        ...(fields ? { fields } : {}),
        ...(remember === false ? { remember } : {}),
        ...(dismiss ? { dismiss: true as const } : {}),
      });
      await bestEffort("re-read the thread", refresh());
    };
    const react = async (message: ThreadMessage, reaction: MessageReaction) => {
      try {
        await rpc.threads.react({
          ...target,
          messageId: message.id,
          reaction,
          clientNonce: newClientId(),
        });
        await bestEffort("re-read the thread", refresh());
      } catch (error) {
        reportFailure(t`Could not update reaction`)(error);
      }
    };
    const addQuote = (message: ThreadMessage, text: string) => {
      if (replyQuotes.some((quoted) => quoted.message.id === message.id && quoted.text === text))
        return;
      if (replyQuotes.length >= MAX_REPLY_QUOTES) {
        setSendError(t`A reply can quote up to ${MAX_REPLY_QUOTES} passages.`);
        return;
      }
      arm([...replyQuotes, { message, text }]);
    };
    const authorOf = (message: ThreadMessage) =>
      messageAuthorName(message, meId, (id) => view.resolveMemberName(id) ?? env.bot?.name, {
        you: t`You`,
        bot: t`Bot`,
      });
    const body = (
      <div className="flex min-h-0 flex-1 flex-col pt-14" data-testid="sub-thread-view">
        <SubThreadBar
          thread={thread}
          quote={quote}
          pending={rename.pending || toggle.pending}
          onBack={onBack}
          onRename={(title) => rename.run(title)}
          onToggleClosed={() => toggle.run()}
        />
        {sync.loading && !snapshot ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        ) : (
          <Transcript
            key={thread.threadId}
            meId={meId}
            scrollRef={scrollRef}
            scrollRequest={scrollRequest}
            onScrollRequestHandled={() => setScrollRequest(null)}
            followRequest={followRequest}
            {...view.transcriptProps}
            // A thread's page of messages is its whole history here; nothing older to load.
            olderCursor={null}
            showToolActivity={showToolActivity}
            unreadAfterSeq={null}
            loadingOlder={false}
            userBubble={userBubble}
            markedUnreadMessageId={markedUnread}
            onLoadOlder={() => undefined}
            onAnswer={answer}
            onReply={(message) => {
              setReplyTarget(message);
              setReplyQuotes([]);
            }}
            onMarkUnread={(message) => {
              void rpc.threads
                .markUnread({ ...target, messageId: message.id })
                .then(() => setMarkedUnread(message.id))
                .catch(reportFailure(t`Could not mark unread`));
            }}
            onQuote={addQuote}
            onReact={react}
            onJumpToMessage={(messageId) => setScrollRequest({ messageId, nonce: Date.now() })}
            onRefresh={refresh}
            // Peer conversations and skill routines open from the main chat only.
            onOpenPeerMessages={() => undefined}
            onAddRoutine={() => undefined}
            rpc={rpc}
            {...env.transcript}
          />
        )}
      </div>
    );
    const composer = (
      <div className="pointer-events-none relative z-30 -mt-7">
        <Composer
          key={thread.threadId}
          draftKey={`bot:${botId}:thread:${thread.threadId}`}
          enterToSend={enterToSend}
          sendColors={userBubble}
          activeName={env.bot?.name}
          running={view.composerRunning}
          pendingAttachments={[]}
          attachmentNotice={attachmentNotice}
          sendError={sendError}
          onDraftEdited={() => setAttachmentNotice(null)}
          onOpenModels={() => env.openSettings("models")}
          onOpenConnections={() => env.openSettings("models")}
          onOpenBilling={() => env.openSettings("billing")}
          runError={displayedRunError}
          runErrorId={displayedRunErrorId}
          onRunErrorPresented={(runId) => setDismissedErrors((ids) => new Set(ids).add(runId))}
          onDismissError={() => {
            setSendError(null);
            if (runError && snapshot?.run) {
              const runId = snapshot.run.id;
              setDismissedErrors((ids) => new Set(ids).add(runId));
            }
          }}
          onRetryRun={retry}
          sending={sending}
          fileInputRef={fileInputRef}
          onAttachmentPick={() => {
            setAttachmentNotice(t`Files cannot be attached in a thread yet.`);
            return false;
          }}
          onRemoveAttachment={() => undefined}
          onSend={send}
          onStop={stop}
          phoneCallsEnabled={false}
          artifactTarget={view.artifactTarget}
          replyTarget={replyTarget}
          replyQuotes={replyQuotes}
          quoteActions={{
            authorOf,
            remove: (index) => arm(replyQuotes.filter((_, place) => place !== index)),
            comment: (index, comment) =>
              arm(
                replyQuotes.map((quoted, place) =>
                  place === index ? { ...quoted, comment: comment || undefined } : quoted,
                ),
              ),
          }}
          replyTargetName={replyTarget ? authorOf(replyTarget) : undefined}
          onClearReply={() => arm([])}
        />
      </div>
    );
    return { body, composer };
  }, [
    thread,
    env,
    target,
    snapshot,
    view,
    quote,
    botId,
    rpc,
    refresh,
    sync.loading,
    rename,
    toggle,
    onBack,
    scrollRequest,
    followRequest,
    replyTarget,
    replyQuotes,
    sendError,
    dismissedErrors,
    attachmentNotice,
    sending,
    markedUnread,
    arm,
    meId,
    enterToSend,
    showToolActivity,
    userBubble,
    t,
  ]);
  return <SubThreadSlotsContext value={slots}>{children}</SubThreadSlotsContext>;
}
