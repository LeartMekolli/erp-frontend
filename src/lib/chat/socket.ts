import { decodeJwt } from "jose";

import type { ChatEvent } from "@/lib/api/schema-types";
import { SessionEndedError } from "@/lib/session/client-session";

/**
 * What AMI uses of a socket.io-client `Socket`; tests pass `memoryChatSocket`. `open` must give back a socket that
 * doesn't reconnect by itself (`reconnection: false`) and isn't connected yet: `connectChat` connects it, and opens a
 * fresh one, with a fresh token, for every retry. A server disconnect isn't retried by socket.io-client anyway.
 */
export interface SocketLike {
  connect(): void;
  disconnect(): void;
  on(event: string, listener: (...args: unknown[]) => void): void;
  off(event: string, listener?: (...args: unknown[]) => void): void;
  emit(event: string, body: unknown, ack?: (reply: unknown) => void): void;
  auth: { token?: string };
}

export type ChatStatus = "connecting" | "live" | "reconnecting" | "closed";

export interface ChatConnection {
  status(): ChatStatus;
  onStatus(listener: (status: ChatStatus) => void): () => void;
  onEvent(listener: (event: ChatEvent) => void): () => void;
  /** Called after each reconnect, so open views refetch: nothing is replayed. */
  onResume(listener: () => void): () => void;
  typing(conversationId: string): void;
  close(): void;
}

export interface ConnectChatOptions {
  open: (auth: { token: string }) => SocketLike;
  getToken: (options?: { force?: boolean }) => Promise<string>;
  /** When the access token runs out, in milliseconds since the epoch, from its `exp`; the client refreshes 60 s before. */
  expiresAt: (token: string) => number;
  onSignedOut: () => void;
  /**
   * Who the screens show (`/me`). Tabs share one session, so another tab signing in as someone else hands this tab
   * that person's token; a `ready` for anyone but this person closes chat rather than show their conversations here.
   */
  userId?: string;
  now?: () => number;
}

/**
 * `error { code }` is `unauthorized | forbidden | token_expired | revoked` (`chat.gateway.ts:159`). Neither it nor
 * `ready` is in OpenAPI, so they are read by hand below; an unknown code is treated as a lost connection.
 */

/** The answer to `auth.refresh` (`chat.gateway.ts:164`). */
interface RefreshAck {
  ok: boolean;
  code?: string;
}

/** The server forgets someone's presence after 90 s (`presence.service.ts:9`), so ping well within that. */
const PING_EVERY_MS = 30_000;
/** The token is renewed this long before it runs out. */
const REFRESH_EARLY_MS = 60_000;
/** Never renew more often than this, so a token that is already near its end can't spin the timer. */
const MIN_REFRESH_WAIT_MS = 1_000;
/** When a renewal fails for a reason that isn't the session ending (offline), try again after this. */
const REFRESH_RETRY_MS = 5_000;
/** A socket that has connected must say `ready` within this long, or it is dropped and tried again. */
const READY_WITHIN_MS = 15_000;
const BACKOFF_FIRST_MS = 1_000;
const BACKOFF_MAX_MS = 30_000;
const BACKOFF_JITTER = 0.2;
/** `typing` is sent at most once in this long for each conversation (the server throttles to the same). */
const TYPING_EVERY_MS = 3_000;

/** The `exp` of an access token, in milliseconds. A token that can't be read counts as already run out. */
export function tokenExpiresAt(token: string): number {
  try {
    const { exp } = decodeJwt(token);
    return typeof exp === "number" ? exp * 1000 : 0;
  } catch {
    return 0;
  }
}

/**
 * One chat connection for the whole tab. It opens a socket with a token and sends nothing before the server's
 * `ready`. Every way the connection can end is handled here, so screens only see `status`, events and `onResume`:
 * - the token is renewed on the open socket 60 s before it runs out (`auth.refresh`); a refused renewal, or a
 *   `token_expired` error (a background tab's timers are throttled, so the renewal can come late), reconnects
 *   quietly with a forced token, never a sign-out;
 * - `unauthorized` gets one forced refresh, then backs off (the session layer alone decides to sign out); `revoked`
 *   signs out; `forbidden` closes chat without signing out, and so does a `ready` for someone other than `userId`;
 * - any other loss of the connection retries with a growing wait, and tells `onResume` listeners when it is back.
 */
export function connectChat(options: ConnectChatOptions): ChatConnection {
  const now = options.now ?? Date.now;

  let status: ChatStatus = "connecting";
  let closed = false;
  /** Each socket we open gets the next number; everything a socket does after a newer one opened is ignored. */
  let generation = 0;
  let socket: SocketLike | null = null;
  let detach: (() => void) | null = null;
  let token = "";
  /** Whether the connection has been live before, so the next `ready` is a resume. */
  let wasLive = false;
  /** Failed attempts since the last `ready`; sets the wait. */
  let attempts = 0;
  /** An `unauthorized` since the last `ready`. */
  let unauthorizedOnce = false;
  let pingTimer: ReturnType<typeof setInterval> | null = null;
  let refreshTimer: ReturnType<typeof setTimeout> | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Runs while a connected socket hasn't said `ready` yet. */
  let readyTimer: ReturnType<typeof setTimeout> | null = null;
  const lastTyping = new Map<string, number>();

  const statusListeners = new Set<(status: ChatStatus) => void>();
  const eventListeners = new Set<(event: ChatEvent) => void>();
  const resumeListeners = new Set<() => void>();

  function setStatus(next: ChatStatus) {
    if (status === next) return;
    status = next;
    for (const listener of [...statusListeners]) listener(next);
  }

  function stopTimers() {
    if (pingTimer) clearInterval(pingTimer);
    if (refreshTimer) clearTimeout(refreshTimer);
    if (retryTimer) clearTimeout(retryTimer);
    if (readyTimer) clearTimeout(readyTimer);
    pingTimer = null;
    refreshTimer = null;
    retryTimer = null;
    readyTimer = null;
  }

  /** Lets go of the current socket without its disconnect reaching us. */
  function dropSocket() {
    stopTimers();
    // Typing times belong to one socket; keeping them would only grow.
    lastTyping.clear();
    detach?.();
    detach = null;
    socket?.disconnect();
    socket = null;
  }

  function end() {
    closed = true;
    generation += 1;
    dropSocket();
    setStatus("closed");
  }

  function signOut() {
    if (closed) return;
    end();
    options.onSignedOut();
  }

  /** The wait before attempt `n`: 1 s, 2 s, 4 s … up to 30 s, give or take 20 %. */
  function backoff(n: number): number {
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_FIRST_MS * 2 ** n);
    return Math.round(base * (1 + (Math.random() * 2 - 1) * BACKOFF_JITTER));
  }

  function retryLater() {
    if (closed) return;
    generation += 1;
    dropSocket();
    setStatus("reconnecting");
    const wait = backoff(attempts);
    attempts += 1;
    retryTimer = setTimeout(() => {
      retryTimer = null;
      // After an `unauthorized` every try asks the session layer for a forced token, so a session that is really over
      // ends there, and a server fault just keeps backing off.
      void start(unauthorizedOnce);
    }, wait);
  }

  /** Reconnects at once with a token the session layer is made to refresh first. */
  function reconnectNow() {
    if (closed) return;
    generation += 1;
    dropSocket();
    setStatus("reconnecting");
    void start(true);
  }

  function scheduleRefresh(mine: number, delay: number) {
    if (refreshTimer) clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      void refresh(mine);
    }, delay);
  }

  function nextRefreshDelay(): number {
    return Math.max(MIN_REFRESH_WAIT_MS, options.expiresAt(token) - REFRESH_EARLY_MS - now());
  }

  async function refresh(mine: number) {
    let next: string;
    try {
      next = await options.getToken();
      // The session only refreshes a token with under 30 s left (`client-session.ts` `REFRESH_EARLY_MS`), and chat renews
      // 60 s early, so it hands back the token we hold: the gateway would accept it and the timer would spin once a
      // second until then. Force the renewal (single-flight in the session layer).
      if (next === token) next = await options.getToken({ force: true });
    } catch (error) {
      if (mine !== generation || closed) return;
      if (error instanceof SessionEndedError) end();
      else scheduleRefresh(mine, REFRESH_RETRY_MS);
      return;
    }
    if (mine !== generation || closed || !socket) return;
    const current = socket;
    current.emit("auth.refresh", { token: next }, (reply) => {
      if (mine !== generation || closed) return;
      if ((reply as RefreshAck | null)?.ok) {
        token = next;
        current.auth.token = next;
        scheduleRefresh(mine, nextRefreshDelay());
      } else {
        reconnectNow();
      }
    });
  }

  function onReady(mine: number) {
    attempts = 0;
    unauthorizedOnce = false;
    const resumed = wasLive;
    wasLive = true;
    setStatus("live");
    if (readyTimer) clearTimeout(readyTimer);
    readyTimer = null;
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => socket?.emit("presence.ping", {}), PING_EVERY_MS);
    scheduleRefresh(mine, nextRefreshDelay());
    if (resumed) for (const listener of [...resumeListeners]) listener();
  }

  function onError(code: string) {
    if (code === "token_expired") {
      reconnectNow();
    } else if (code === "unauthorized") {
      // The gateway answers every handshake failure but a wrong kind of account with `unauthorized`, Redis or database
      // trouble included (`chat.gateway.ts:115-117`, `token-authenticator.ts:21-39`), so it never signs anyone out
      // here. The first one reconnects with a forced token; after that the session layer decides (a forced token fetch
      // that finds the session over ends it), and until then we back off.
      if (unauthorizedOnce) retryLater();
      else {
        unauthorizedOnce = true;
        reconnectNow();
      }
    } else if (code === "revoked") {
      signOut();
    } else if (code === "forbidden") {
      // A suspended workspace, or an account kind with no chat (`chat.gateway.ts:285-288`). Not a revoked session, so
      // no sign-out: chat stops, and the rest of AMI shows why through its own answers.
      end();
    } else {
      retryLater();
    }
  }

  async function start(force: boolean) {
    const mine = generation;
    let fresh: string;
    try {
      fresh = await options.getToken(force ? { force: true } : undefined);
    } catch (error) {
      if (mine !== generation || closed) return;
      if (error instanceof SessionEndedError) end();
      else retryLater();
      return;
    }
    // A close, or a newer attempt, came while the token was being fetched.
    if (mine !== generation || closed) return;

    token = fresh;
    const next = options.open({ token: fresh });
    socket = next;

    const handlers: Record<string, (...args: unknown[]) => void> = {
      ready: (body) => {
        if (mine !== generation) return;
        const readyFor = (body as { user_id?: string } | null)?.user_id;
        if (options.userId && readyFor && readyFor !== options.userId) {
          end();
          return;
        }
        onReady(mine);
      },
      event: (event) => {
        if (mine !== generation) return;
        for (const listener of [...eventListeners]) listener(event as ChatEvent);
      },
      error: (body) => {
        if (mine === generation) onError((body as { code?: string } | null)?.code ?? "");
      },
      // The server refused or dropped us, or the network failed: socket.io-client won't retry, we do.
      disconnect: () => {
        if (mine === generation) retryLater();
      },
      connect_error: () => {
        if (mine === generation) retryLater();
      },
    };
    for (const [name, handler] of Object.entries(handlers)) next.on(name, handler);
    detach = () => {
      for (const [name, handler] of Object.entries(handlers)) next.off(name, handler);
    };
    // Connected but no `ready` (the server's token check or presence call hung): don't sit in "connecting" for good.
    // Set before `connect`, because a socket may say `ready` at once.
    readyTimer = setTimeout(() => {
      readyTimer = null;
      if (mine === generation) retryLater();
    }, READY_WITHIN_MS);
    next.connect();
  }

  void start(false);

  return {
    status: () => status,

    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },

    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },

    onResume(listener) {
      resumeListeners.add(listener);
      return () => resumeListeners.delete(listener);
    },

    typing(conversationId) {
      if (status !== "live" || !socket) return;
      const last = lastTyping.get(conversationId);
      const at = now();
      if (last !== undefined && at - last < TYPING_EVERY_MS) return;
      lastTyping.set(conversationId, at);
      socket.emit("typing", { conversation_id: conversationId });
    },

    close() {
      if (closed) return;
      end();
    },
  };
}
