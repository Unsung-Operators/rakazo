/** Where the user finds what a sender needs; the key itself never reaches the bot. */
export const ROUTINE_WEBHOOK_SETUP_NOTE =
  "The user copies the URL and key from this routine in Routines on the web or desktop app, or a webhook's from the routine's row in its chat. Never ask them for the key. A webhook sender can choose the thread a delivery runs in by adding rakazo_thread_key (a name it picks, such as an issue key; the thread is made if missing), or rakazo_thread_id (an existing thread of this bot), with optional rakazo_thread_title and rakazo_thread_close: true, to the payload's top level or as rakazo-thread-* headers.";

/** A chat trigger takes each message in that app, so the bot stops replying there as usual. */
export const ROUTINE_CHAT_TRIGGER_NOTE =
  "Each message the bot receives in that chat app now starts this routine instead of a normal reply, until it is paused or removed.";
