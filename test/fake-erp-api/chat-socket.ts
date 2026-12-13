import type { Server as HttpServer } from "node:http";

import { Server } from "socket.io";

import { fakeState } from "./state";

/**
 * The fake erp-api's chat socket for Playwright: Socket.IO on the same HTTP server, namespace `/chat`, like
 * `chat.gateway.ts`. A client connects with `auth: { token }`; a token the fake doesn't know gets `error { code:
 * "unauthorized" }` and a disconnect, otherwise the server sends `ready { user_id }`. Each event the chat store
 * publishes to that person is forwarded on the `event` channel. `auth.refresh`, `typing` and `presence.ping` are
 * answered with `{ ok }`; the fake keeps no presence and shows no typing to others.
 *
 * Vitest uses `test/chat-socket.ts`, the same behaviour in memory.
 */
export interface ChatSockets {
  /** The server drops every connection, as a restart would; the clients reconnect on their own. */
  drop(): void;
  /** `/__reset` replaced the store the sockets were listening to: close them, so each reconnects to the new one. */
  reset(): void;
}

export function attachChatSockets(httpServer: HttpServer): ChatSockets {
  // The fake allows any origin, like its HTTP side.
  const io = new Server(httpServer, { cors: { origin: true }, transports: ["websocket"] });
  const chat = io.of("/chat");

  chat.on("connection", (socket) => {
    const token = (socket.handshake.auth as { token?: unknown } | undefined)?.token;
    const user = typeof token === "string" ? fakeState().authenticate(token) : null;
    if (!user) {
      socket.emit("error", { code: "unauthorized" });
      socket.disconnect(true);
      return;
    }

    const stop = fakeState().chat.subscribe((userIds, event) => {
      if (userIds.includes(user.id)) socket.emit("event", event);
    });
    socket.on("disconnect", stop);

    socket.on("auth.refresh", (body: { token?: unknown } | undefined, ack?: (reply: { ok: boolean; code?: string }) => void) => {
      const next = typeof body?.token === "string" ? fakeState().authenticate(body.token) : null;
      ack?.(next && next.id === user.id ? { ok: true } : { ok: false, code: "unauthorized" });
    });
    socket.on("typing", (_body: unknown, ack?: (reply: { ok: boolean }) => void) => ack?.({ ok: true }));
    socket.on("presence.ping", (_body: unknown, ack?: (reply: { ok: boolean }) => void) => ack?.({ ok: true }));

    socket.emit("ready", { user_id: user.id });
  });

  return {
    drop: () => void chat.disconnectSockets(true),
    reset: () => void chat.disconnectSockets(true),
  };
}
