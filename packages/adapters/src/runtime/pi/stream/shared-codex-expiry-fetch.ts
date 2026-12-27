import type { ModelsSimpleStreamOptions } from "@earendil-works/pi-ai";
import { deadlineSignal, withAbort } from "@rakazo/core";
import { bestEffort } from "@rakazo/logging";

const RESPONSES_URL = "https://chatgpt.com/backend-api/codex/responses";
const MAX_ERROR_BYTES = 16_384;
const ERROR_BODY_TIMEOUT_MS = 2_000;

type Fetch = NonNullable<ModelsSimpleStreamOptions["fetch"]>;
type Recover = (rejected: string, account: string, signal?: AbortSignal) => Promise<string>;

const terminalResponse = () =>
  new Response(
    JSON.stringify({ error: { message: "ChatGPT authorization could not be renewed." } }),
    {
      status: 401,
      headers: { "content-type": "application/json" },
    },
  );

async function isExplicitExpiry(response: Response, signal?: AbortSignal): Promise<boolean> {
  if (response.status !== 401 || response.redirected || !response.body) return false;
  const reader = response.clone().body?.getReader();
  if (!reader) return false;
  const bounded = deadlineSignal(ERROR_BODY_TIMEOUT_MS, signal);
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const part = await withAbort(reader.read(), bounded);
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > MAX_ERROR_BYTES) return false;
      text += decoder.decode(part.value, { stream: true });
    }
    const value: { error?: { code?: unknown } } | null = JSON.parse(text + decoder.decode());
    return value?.error?.code === "token_expired";
  } catch {
    return false;
  } finally {
    // A cloned branch must not block while the original remains available to Pi.
    void bestEffort("cancel Codex expiry inspection", reader.cancel());
  }
}

/** Only the exact Codex SSE POST is replayable; Pi supplies a string or compressed bytes. */
export function sharedCodexExpiryFetch(fetch: Fetch, recover: Recover): Fetch {
  let accepted = false;
  let terminal: { bearer: string; account: string } | undefined;
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : undefined;
    if (url !== RESPONSES_URL || init?.method !== "POST") return fetch(input, init);
    const headers = new Headers(init.headers);
    const bearer = headers.get("authorization");
    const account = headers.get("chatgpt-account-id");
    // Pi can retry a terminal SSE error with its original captured headers.
    if (terminal && bearer === terminal.bearer && account === terminal.account)
      return terminalResponse();
    const request = { ...init, redirect: "error" as const };
    const response = await fetch(input, request);
    accepted ||= response.ok;
    if (accepted || terminal || init.signal?.aborted || response.status !== 401) return response;
    const body = request.body;
    if (typeof body !== "string" && !ArrayBuffer.isView(body)) return response;
    if (!bearer?.startsWith("Bearer ") || !account) return response;
    if (!(await isExplicitExpiry(response, init.signal ?? undefined))) return response;
    init.signal?.throwIfAborted();
    terminal = { bearer, account };
    void bestEffort("cancel rejected Codex response", response.body?.cancel());
    const rejected = bearer.slice("Bearer ".length);
    const next = await recover(rejected, account, init.signal ?? undefined);
    init.signal?.throwIfAborted();
    if (!next || next === rejected) throw new Error("ChatGPT authorization could not be renewed.");
    headers.set("authorization", `Bearer ${next}`);
    const replay = await fetch(input, { ...request, headers });
    accepted ||= replay.ok;
    return replay;
  };
}
