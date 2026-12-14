import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FAKE_PASSWORD, STAFF, WORKSPACE } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { memoryChatSocket, type MemoryChatSocket } from "../../../test/chat-socket";
import { SessionEndedError } from "../session/client-session";

import { connectChat, type ChatStatus, type SocketLike } from "./socket";

const TOKEN_LIFETIME_MS = 10 * 60_000;

/** A staff access token the fake accepts, as the sign-in gives it. */
function freshToken(): string {
  const tokens = fakeState().login(WORKSPACE, STAFF.email, FAKE_PASSWORD);
  if ("status" in tokens) throw new Error("fake login failed");
  return tokens.access_token;
}

/** Lets the pending token fetch and the socket's `ready` (a microtask) settle. */
async function settle() {
  await vi.advanceTimersByTimeAsync(0);
  await vi.advanceTimersByTimeAsync(0);
}

/** A socket a test drives by hand, for the cases the in-memory server never produces. */
interface StubSocket extends SocketLike {
  connects: number;
  /** Plays an event from the server. */
  fire(event: string, ...args: unknown[]): void;
}

function stubSocket(onConnect?: (socket: StubSocket) => void): StubSocket {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const socket: StubSocket = {
    auth: {},
    connects: 0,
    connect() {
      socket.connects += 1;
      onConnect?.(socket);
    },
    disconnect() {},
    on(event, listener) {
      const set = listeners.get(event) ?? new Set();
      set.add(listener);
      listeners.set(event, set);
    },
    off(event, listener) {
      if (listener) listeners.get(event)?.delete(listener);
      else listeners.delete(event);
    },
    emit() {},
    fire(event, ...args) {
      for (const listener of [...(listeners.get(event) ?? [])]) listener(...args);
    },
  };
  return socket;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"] });
  // No jitter: the waits below are exactly 1 s, 2 s, 4 s.
  vi.spyOn(Math, "random").mockReturnValue(0.5);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function setupMemory() {
  const sockets: MemoryChatSocket[] = [];
  const getToken = vi.fn<(options?: { force?: boolean }) => Promise<string>>(async () => freshToken());
  const onSignedOut = vi.fn();
  const connection = connectChat({
    open: ({ token }) => {
      const socket = memoryChatSocket(token);
      sockets.push(socket);
      return socket;
    },
    getToken,
    expiresAt: () => Date.now() + TOKEN_LIFETIME_MS,
    onSignedOut,
  });
  const statuses: ChatStatus[] = [];
  connection.onStatus((status) => statuses.push(status));
  return { connection, sockets, getToken, onSignedOut, statuses };
}

function setupStub(
  open: () => SocketLike,
  onSignedOut = vi.fn(),
  getToken: (options?: { force?: boolean }) => Promise<string> = async () => "token",
) {
  const connection = connectChat({
    open,
    getToken,
    expiresAt: () => Date.now() + TOKEN_LIFETIME_MS,
    onSignedOut,
  });
  return { connection, onSignedOut };
}

describe("connectChat", () => {
  it("waits for ready before sending a presence ping", async () => {
    const { connection, sockets } = setupMemory();
    expect(connection.status()).toBe("connecting");

    await settle();
    expect(connection.status()).toBe("live");
    // Nothing went out before `ready`, and the first ping comes 30 s after it.
    expect(sockets[0]!.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sockets[0]!.sent).toEqual([{ event: "presence.ping", body: {}, ready: true }]);
    connection.close();
  });

  it("reconnects after token_expired with a fresh token", async () => {
    const { connection, sockets, getToken, onSignedOut, statuses } = setupMemory();
    await settle();
    expect(getToken).toHaveBeenLastCalledWith(undefined);

    sockets[0]!.expireToken();
    expect(connection.status()).toBe("reconnecting");
    expect(getToken).toHaveBeenLastCalledWith({ force: true });

    await settle();
    expect(connection.status()).toBe("live");
    expect(sockets).toHaveLength(2);
    expect(statuses).toEqual(["live", "reconnecting", "live"]);
    expect(onSignedOut).not.toHaveBeenCalled();
    connection.close();
  });

  it("signs out on revoked", async () => {
    const socket = stubSocket((current) => current.fire("ready", { user_id: "u" }));
    const { connection, onSignedOut } = setupStub(() => socket);
    await settle();
    expect(connection.status()).toBe("live");

    socket.fire("error", { code: "revoked" });
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    expect(connection.status()).toBe("closed");
    // The server's disconnect that follows doesn't start a retry.
    socket.fire("disconnect", "io server disconnect");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.connects).toBe(1);
  });

  it("refreshes once on unauthorized, then ends chat without signing out", async () => {
    const sockets: StubSocket[] = [];
    const getToken = vi.fn<(options?: { force?: boolean }) => Promise<string>>(async () => "token");
    const { connection, onSignedOut } = setupStub(() => {
      const socket = stubSocket();
      sockets.push(socket);
      return socket;
    }, vi.fn(), getToken);
    await settle();
    expect(getToken).toHaveBeenLastCalledWith(undefined);
    sockets[0]!.fire("error", { code: "unauthorized" });
    expect(onSignedOut).not.toHaveBeenCalled();
    expect(getToken).toHaveBeenLastCalledWith({ force: true });
    await settle();
    expect(sockets).toHaveLength(2);

    // A fresh token didn't help: the token or the person is bad. The session layer decides about signing out.
    sockets[1]!.fire("error", { code: "unauthorized" });
    expect(connection.status()).toBe("closed");
    expect(onSignedOut).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sockets).toHaveLength(2);
  });

  it("allows another forced refresh after an unauthorized once the socket has been ready", async () => {
    const sockets: StubSocket[] = [];
    const { connection } = setupStub(() => {
      const socket = stubSocket((current) => {
        // The first socket is refused; the second is accepted.
        if (sockets.length === 2) current.fire("ready", { user_id: "u" });
      });
      sockets.push(socket);
      return socket;
    });
    await settle();
    sockets[0]!.fire("error", { code: "unauthorized" });
    await settle();
    expect(connection.status()).toBe("live");
    sockets[1]!.fire("error", { code: "unauthorized" });
    await settle();
    // The `ready` in between cleared the count, so this one is a first again: it reconnects instead of ending chat.
    expect(connection.status()).toBe("reconnecting");
    expect(sockets).toHaveLength(3);
    connection.close();
  });

  it("backs off without a forced token or a sign-out on unavailable", async () => {
    const sockets: StubSocket[] = [];
    const getToken = vi.fn<(options?: { force?: boolean }) => Promise<string>>(async () => "token");
    const { connection, onSignedOut } = setupStub(() => {
      const socket = stubSocket();
      sockets.push(socket);
      return socket;
    }, vi.fn(), getToken);
    await settle();

    sockets[0]!.fire("error", { code: "unavailable" });
    expect(connection.status()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(sockets).toHaveLength(2);
    expect(getToken).toHaveBeenLastCalledWith(undefined);

    sockets[1]!.fire("error", { code: "unavailable" });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(sockets).toHaveLength(3);
    expect(getToken).not.toHaveBeenCalledWith({ force: true });
    expect(onSignedOut).not.toHaveBeenCalled();
    connection.close();
  });

  it("treats an unknown error code as a lost connection", async () => {
    const sockets: StubSocket[] = [];
    const { connection, onSignedOut } = setupStub(() => {
      const socket = stubSocket();
      sockets.push(socket);
      return socket;
    });
    await settle();
    sockets[0]!.fire("error", { code: "something_new" });
    expect(connection.status()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(sockets).toHaveLength(2);
    expect(onSignedOut).not.toHaveBeenCalled();
    connection.close();
  });

  it("ends the session through the session layer when the forced token says it is over", async () => {
    const getToken = vi.fn<(options?: { force?: boolean }) => Promise<string>>(async (options) => {
      if (options?.force) throw new SessionEndedError("revoked");
      return "token";
    });
    const sockets: StubSocket[] = [];
    const { connection, onSignedOut } = setupStub(() => {
      const socket = stubSocket();
      sockets.push(socket);
      return socket;
    }, vi.fn(), getToken);
    await settle();
    sockets[0]!.fire("error", { code: "unauthorized" });
    await settle();
    // The session layer announces the end itself; chat only closes.
    expect(connection.status()).toBe("closed");
    expect(onSignedOut).not.toHaveBeenCalled();
  });

  it("closes without signing out on forbidden", async () => {
    const socket = stubSocket((current) => current.fire("ready", { user_id: "u" }));
    const { connection, onSignedOut } = setupStub(() => socket);
    await settle();
    socket.fire("error", { code: "forbidden" });
    expect(connection.status()).toBe("closed");
    expect(onSignedOut).not.toHaveBeenCalled();
    socket.fire("disconnect", "io server disconnect");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.connects).toBe(1);
  });

  it("closes without signing out when the socket is ready for someone else", async () => {
    const socket = stubSocket((current) => current.fire("ready", { user_id: "someone-else" }));
    const onSignedOut = vi.fn();
    const connection = connectChat({
      open: () => socket,
      getToken: async () => "token",
      expiresAt: () => Date.now() + TOKEN_LIFETIME_MS,
      onSignedOut,
      userId: "me",
    });
    await settle();
    expect(connection.status()).toBe("closed");
    expect(onSignedOut).not.toHaveBeenCalled();
    // No ping or refresh goes out on the closed socket, and nothing retries.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(socket.connects).toBe(1);
  });

  it("goes live when the socket is ready for the person on screen", async () => {
    const socket = stubSocket((current) => current.fire("ready", { user_id: "me" }));
    const connection = connectChat({
      open: () => socket,
      getToken: async () => "token",
      expiresAt: () => Date.now() + TOKEN_LIFETIME_MS,
      onSignedOut: vi.fn(),
      userId: "me",
    });
    await settle();
    expect(connection.status()).toBe("live");
    connection.close();
  });

  it("tries again when a connected socket never says ready", async () => {
    const sockets: StubSocket[] = [];
    const { connection } = setupStub(() => {
      const socket = stubSocket();
      sockets.push(socket);
      return socket;
    });
    await settle();
    expect(connection.status()).toBe("connecting");
    await vi.advanceTimersByTimeAsync(14_999);
    expect(connection.status()).toBe("connecting");
    await vi.advanceTimersByTimeAsync(1);
    expect(connection.status()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(sockets).toHaveLength(2);
    connection.close();
  });

  it("doesn't time out a socket that said ready", async () => {
    const { connection, sockets } = setupMemory();
    await settle();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connection.status()).toBe("live");
    expect(sockets).toHaveLength(1);
    connection.close();
  });

  it("forces a new token when the session still hands back the one it holds", async () => {
    const start = Date.now();
    const lifetimes: Record<string, number> = { old: start + TOKEN_LIFETIME_MS, new: start + 2 * TOKEN_LIFETIME_MS };
    let issued = "old";
    // The session layer refreshes only under 30 s left, so a plain call returns the same token until forced.
    const getToken = vi.fn<(options?: { force?: boolean }) => Promise<string>>(async (options) => {
      if (options?.force) issued = "new";
      return issued;
    });
    const refreshed: unknown[] = [];
    const connection = connectChat({
      open: () => {
        const socket = stubSocket((current) => current.fire("ready", { user_id: "u" }));
        socket.emit = (event, body, ack) => {
          if (event !== "auth.refresh") return;
          refreshed.push(body);
          ack?.({ ok: true });
        };
        return socket;
      },
      getToken,
      expiresAt: (token) => lifetimes[token] ?? 0,
      onSignedOut: vi.fn(),
    });
    await settle();

    await vi.advanceTimersByTimeAsync(TOKEN_LIFETIME_MS - 60_000);
    await settle();
    expect(getToken).toHaveBeenLastCalledWith({ force: true });
    expect(refreshed).toEqual([{ token: "new" }]);
    // Without the forced call the timer would fire again every second.
    await vi.advanceTimersByTimeAsync(10_000);
    expect(refreshed).toHaveLength(1);
    connection.close();
  });

  it("backs off and calls onResume after a dropped connection", async () => {
    const { connection, sockets, onSignedOut } = setupMemory();
    const onResume = vi.fn();
    connection.onResume(onResume);
    await settle();
    expect(onResume).not.toHaveBeenCalled();

    sockets[0]!.drop();
    expect(connection.status()).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(999);
    expect(sockets).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(sockets).toHaveLength(2);
    expect(connection.status()).toBe("live");
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(onSignedOut).not.toHaveBeenCalled();
    connection.close();
  });

  it("doubles the wait while the server keeps refusing, up to 30 s", async () => {
    let opened = 0;
    const { connection } = setupStub(() => {
      opened += 1;
      return stubSocket((socket) => socket.fire("disconnect", "io server disconnect"));
    });
    await settle();
    expect(opened).toBe(1);
    for (const [wait, total] of [
      [1_000, 2],
      [2_000, 3],
      [4_000, 4],
      [8_000, 5],
      [16_000, 6],
      [30_000, 7],
      [30_000, 8],
    ] as const) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(opened).toBe(total - 1);
      await vi.advanceTimersByTimeAsync(1);
      await settle();
      expect(opened).toBe(total);
    }
    connection.close();
  });

  it("sends auth.refresh before the token runs out", async () => {
    const expiry = Date.now() + TOKEN_LIFETIME_MS;
    const sockets: MemoryChatSocket[] = [];
    const connection = connectChat({
      open: ({ token }) => {
        const socket = memoryChatSocket(token);
        sockets.push(socket);
        return socket;
      },
      getToken: async () => freshToken(),
      expiresAt: () => expiry,
      onSignedOut: vi.fn(),
    });
    await settle();
    const refreshes = () => sockets[0]!.sent.filter((one) => one.event === "auth.refresh");

    await vi.advanceTimersByTimeAsync(TOKEN_LIFETIME_MS - 61_000);
    expect(refreshes()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(refreshes()).toHaveLength(1);
    expect(refreshes()[0]!.body).toEqual({ token: expect.any(String) });
    expect(connection.status()).toBe("live");
    expect(sockets).toHaveLength(1);
    connection.close();
  });

  it("reconnects with a forced token when auth.refresh is refused", async () => {
    const sockets: StubSocket[] = [];
    const getToken = vi.fn<(options?: { force?: boolean }) => Promise<string>>(async () => "token");
    const connection = connectChat({
      open: () => {
        const socket = stubSocket((current) => current.fire("ready", { user_id: "u" }));
        socket.emit = (_event, _body, ack) => ack?.({ ok: false, code: "unauthorized" });
        sockets.push(socket);
        return socket;
      },
      getToken,
      expiresAt: () => Date.now() + TOKEN_LIFETIME_MS,
      onSignedOut: vi.fn(),
    });
    await settle();
    await vi.advanceTimersByTimeAsync(TOKEN_LIFETIME_MS - 60_000);
    await settle();
    expect(sockets).toHaveLength(2);
    expect(getToken).toHaveBeenLastCalledWith({ force: true });
    connection.close();
  });

  it("tries the renewal again on the same socket when auth.refresh is answered unavailable", async () => {
    const sockets: StubSocket[] = [];
    const getToken = vi.fn<(options?: { force?: boolean }) => Promise<string>>(async () => "token");
    let answers: unknown[] = [{ ok: false, code: "unavailable" }, { ok: true }];
    let refreshes = 0;
    const connection = connectChat({
      open: () => {
        const socket = stubSocket((current) => current.fire("ready", { user_id: "u" }));
        // Only renewals are counted and answered: the presence ping goes out every 30 s on the same socket.
        socket.emit = (event, _body, ack) => {
          if (event !== "auth.refresh") return;
          refreshes += 1;
          ack?.(answers.shift());
        };
        sockets.push(socket);
        return socket;
      },
      getToken,
      expiresAt: () => Date.now() + TOKEN_LIFETIME_MS,
      onSignedOut: vi.fn(),
    });
    await settle();
    await vi.advanceTimersByTimeAsync(TOKEN_LIFETIME_MS - 60_000);
    await settle();
    expect(refreshes).toBe(1);
    // Not a reconnect: the same socket stays, still live.
    expect(sockets).toHaveLength(1);
    expect(connection.status()).toBe("live");

    await vi.advanceTimersByTimeAsync(4_999);
    expect(refreshes).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(refreshes).toBe(2);
    expect(sockets).toHaveLength(1);
    expect(connection.status()).toBe("live");
    answers = [];
    connection.close();
  });

  it("sends typing at most once in 3 seconds", async () => {
    const { connection, sockets } = setupMemory();
    await settle();
    const typings = () => sockets[0]!.sent.filter((one) => one.event === "typing");

    connection.typing("c1");
    connection.typing("c1");
    connection.typing("c2");
    expect(typings().map((one) => one.body)).toEqual([{ conversation_id: "c1" }, { conversation_id: "c2" }]);

    await vi.advanceTimersByTimeAsync(2_999);
    connection.typing("c1");
    expect(typings()).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    connection.typing("c1");
    expect(typings()).toHaveLength(3);
    connection.close();
  });

  it("closes without signing out when the session has ended", async () => {
    const onSignedOut = vi.fn();
    const connection = connectChat({
      open: () => stubSocket(),
      getToken: async () => {
        throw new SessionEndedError("none");
      },
      expiresAt: () => 0,
      onSignedOut,
    });
    await settle();
    expect(connection.status()).toBe("closed");
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});
