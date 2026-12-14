import type { ChatEvent } from "../src/lib/api/schema-types";
import type { SocketLike } from "../src/lib/chat/socket";

import { fakeState } from "./fake-erp-api/state";

type Listener = (...args: unknown[]) => void;

/** A `SocketLike` (what AMI uses of a socket.io-client `Socket`) plus the controls a test needs. */
export interface MemoryChatSocket extends SocketLike {
  /** Whether the server accepted the token and sent `ready`. */
  readonly ready: boolean;
  /** Everything the client emitted, in order, with whether the socket was ready by then. */
  readonly sent: { event: string; body: unknown; ready: boolean }[];
  /** The server drops the connection (a restart, a lost route): `disconnect` with `io server disconnect`. */
  drop(): void;
  /** The server finds the token run out: `error { code: "token_expired" }`, then it disconnects (`chat.gateway.ts:159`). */
  expireToken(): void;
}

/**
 * An in-memory stand-in for the chat socket (`chat.gateway.ts`), wired to the fake store: it sends `ready { user_id }`
 * once `connect()` is called with a token the fake accepts, then every event the store publishes to that person
 * arrives on the `event` channel as `{ type, conversation_id, data }`. An unknown token gets `error { code:
 * "unauthorized" }` and a disconnect. `auth.refresh { token }` is answered `{ ok }` like the server's ack, and the
 * socket then carries the new token. Nothing is sent to the client before `ready`; `presence.ping` and `typing` are
 * noted in `sent` and otherwise ignored, as the fake keeps no presence.
 *
 * Delivery is synchronous once the socket is live, so a test that publishes through `fakeState().chat` can assert at
 * once. Only `ready` waits a microtask, as a server's answer would.
 */
export function memoryChatSocket(token: string): MemoryChatSocket {
  const listeners = new Map<string, Set<Listener>>();
  const sent: MemoryChatSocket["sent"] = [];
  let userId: string | null = null;
  let stop: (() => void) | null = null;
  /** Bumped by each connect and disconnect, so a late `ready` of an older attempt is dropped. */
  let attempt = 0;

  const fire = (event: string, ...args: unknown[]) => {
    for (const listener of [...(listeners.get(event) ?? [])]) listener(...args);
  };

  function close(reason: string) {
    attempt += 1;
    const wasOpen = stop !== null || userId !== null;
    stop?.();
    stop = null;
    userId = null;
    if (wasOpen) fire("disconnect", reason);
  }

  const socket: MemoryChatSocket = {
    auth: { token },

    get ready() {
      return userId !== null;
    },

    sent,

    connect() {
      if (stop !== null || userId !== null) return;
      attempt += 1;
      const mine = attempt;
      // `stop` marks the socket as connecting, so a second `connect()` meanwhile is ignored.
      stop = () => {};
      queueMicrotask(() => {
        if (mine !== attempt) return;
        const user = fakeState().authenticate(socket.auth.token ?? "");
        if (!user) {
          fire("error", { code: "unauthorized" });
          close("io server disconnect");
          return;
        }
        userId = user.id;
        stop = fakeState().chat.subscribe((userIds, event: ChatEvent) => {
          if (userIds.includes(user.id)) fire("event", event);
        });
        fire("ready", { user_id: user.id });
      });
    },

    disconnect() {
      close("io client disconnect");
    },

    on(event, listener) {
      const set = listeners.get(event) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(event, set);
    },

    off(event, listener) {
      if (listener) listeners.get(event)?.delete(listener);
      else listeners.delete(event);
    },

    emit(event, body, ack) {
      sent.push({ event, body, ready: userId !== null });
      if (userId === null || event !== "auth.refresh") return;
      const next = (body as { token?: string } | null)?.token;
      const user = next ? fakeState().authenticate(next) : null;
      if (user && user.id === userId) {
        socket.auth.token = next;
        ack?.({ ok: true });
      } else {
        ack?.({ ok: false, code: "unauthorized" });
      }
    },

    drop() {
      close("io server disconnect");
    },

    expireToken() {
      if (userId === null) return;
      fire("error", { code: "token_expired" });
      close("io server disconnect");
    },
  };

  return socket;
}
