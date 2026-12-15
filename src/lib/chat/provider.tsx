"use client";

import { useQueryClient } from "@tanstack/react-query";
import { io, type Socket } from "socket.io-client";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { browserApiUrl } from "@/lib/api/config";
import { clientSession } from "@/lib/session/client-session";

import { applyChatEvent } from "./apply-event";
import type { ChatApi, ConversationQuery } from "./chat-api";
import { chatKeys } from "./keys";
import { createOutbox, type Outbox } from "./outbox";
import { connectChat, tokenExpiresAt, type ChatConnection, type ChatStatus, type SocketLike } from "./socket";
import type { ChatPerson } from "./types";

export interface ChatPanelTarget {
  conversationId: string;
  messageId?: string;
}

/** The Chat page's list: a conversation tab, or the threads list (which stands in for the tabs while it is open). */
export interface ChatPageList {
  tab: ConversationQuery["tab"];
  threads: boolean;
}

export interface ChatContextValue {
  api: ChatApi;
  /**
   * "connecting" from the start until the first `ready`, including while /me hasn't said who is signed in yet (there
   * is nothing to connect for then). Screens show nothing for it: only "reconnecting" gets the "Reconnecting…" line
   * (spec, Reconnecting), so a slow first load never looks like a lost connection.
   */
  status: ChatStatus;
  panel: { open: boolean; target: ChatPanelTarget | null };
  openPanel(target?: ChatPanelTarget): void;
  closePanel(): void;
  /**
   * What the Chat page's list shows. It lives here because `/chat` and `/chat/:conversationId` are two pages that
   * remount each other: choosing a row must keep the tab it was chosen from. A reload starts on All.
   */
  pageList: ChatPageList;
  setPageList(next: ChatPageList): void;
  /** Who is typing in a conversation now, without me. */
  typingIn(conversationId: string): { userId: string; name: string }[];
  sendTyping(conversationId: string): void;
  /** Presence heard since load, over what the cached people say. */
  presenceOf(person: ChatPerson): { online: boolean; lastSeenAt: string | null };
  outbox: Outbox;
}

/** How long someone shows as typing when the event doesn't say (the server sends 6000, `chat.gateway.ts`). */
const TYPING_FALLBACK_MS = 6_000;

const ChatContext = createContext<ChatContextValue | null>(null);

/** The real socket: no reconnection of its own, because `connectChat` opens a fresh socket with a fresh token for every retry. */
function openSocket(initial: { token: string }): SocketLike {
  // The object socket.io keeps as `auth` and sends on connect; `connectChat` updates its token after `auth.refresh`.
  const auth: { token?: string } = { ...initial };
  // socket.io takes the namespace from the URL's path (`chat.gateway.ts:53`, `/chat`) and reaches the server at the
  // default `/socket.io` on the same origin; erp-api is served at the root of `NEXT_PUBLIC_ERP_API_URL`, so a
  // trailing slash or a stray path on the setting can't change either.
  const socket: Socket = io(new URL("/chat", browserApiUrl()).toString(), {
    auth,
    autoConnect: false,
    reconnection: false,
    transports: ["websocket"],
  });
  return {
    auth,
    connect: () => void socket.connect(),
    disconnect: () => void socket.disconnect(),
    on: (event, listener) => void socket.on(event, listener),
    off: (event, listener) => void socket.off(event, listener),
    emit: (event, body, ack) => void (ack ? socket.emit(event, body, ack) : socket.emit(event, body)),
  };
}

interface Typist {
  userId: string;
  name: string;
}

/**
 * The tab's one chat connection and what it tells the screens: the connection's status, live unread counts (written
 * into the query cache by `applyChatEvent`), who is typing, who is online, the panel's open state and the outbox.
 * It opens one socket once there is a signed-in person, and closes it when the session ends, the area or person
 * changes, or the provider unmounts. A change of `api` that keeps the same area and person (permissions loading in)
 * doesn't reconnect.
 */
export function ChatProvider({
  api,
  open = openSocket,
  children,
}: {
  api: ChatApi;
  open?: (auth: { token: string }) => SocketLike;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const { scope, meId } = api;
  const [status, setStatus] = useState<ChatStatus>("connecting");
  const [panel, setPanel] = useState<ChatContextValue["panel"]>({ open: false, target: null });
  const [pageList, setPageList] = useState<ChatPageList>({ tab: "all", threads: false });
  const [typing, setTyping] = useState<Record<string, Typist[]>>({});
  const [presence, setPresence] = useState<Record<string, { online: boolean; lastSeenAt: string | null }>>({});
  const [outbox] = useState(createOutbox);
  const connection = useRef<ChatConnection | null>(null);
  // The latest `open`, so a new function each render never reconnects.
  const openRef = useRef(open);
  useEffect(() => {
    openRef.current = open;
  }, [open]);

  useEffect(() => {
    // Nobody to connect for until /me has said who is signed in.
    if (!meId) return;

    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const typingKey = (conversationId: string, userId: string) => `${conversationId}|${userId}`;

    function stopTyping(conversationId: string, userId: string) {
      const key = typingKey(conversationId, userId);
      const timer = timers.get(key);
      if (timer) clearTimeout(timer);
      timers.delete(key);
      setTyping((all) => {
        const list = all[conversationId];
        if (!list?.some((item) => item.userId === userId)) return all;
        const rest = list.filter((item) => item.userId !== userId);
        const next = { ...all };
        if (rest.length > 0) next[conversationId] = rest;
        else delete next[conversationId];
        return next;
      });
    }

    const live = connectChat({
      open: (auth) => openRef.current(auth),
      getToken: (options) => clientSession().getAccessToken(options),
      expiresAt: tokenExpiresAt,
      onSignedOut: () => void clientSession().signOut("revoked"),
      userId: meId,
    });
    connection.current = live;
    setStatus(live.status());

    const stops = [
      live.onStatus(setStatus),
      live.onEvent((event) => {
        if (event.type === "typing") {
          const { user_id: userId, name, expires_in_ms: ms } = event.data;
          const conversationId = event.conversation_id;
          if (userId === meId || !conversationId) return;
          const key = typingKey(conversationId, userId);
          const earlier = timers.get(key);
          if (earlier) clearTimeout(earlier);
          timers.set(key, setTimeout(() => stopTyping(conversationId, userId), ms || TYPING_FALLBACK_MS));
          setTyping((all) => {
            const others = (all[conversationId] ?? []).filter((item) => item.userId !== userId);
            return { ...all, [conversationId]: [...others, { userId, name }] };
          });
          return;
        }
        if (event.type === "presence") {
          const { user_id: userId, online, last_seen_at: lastSeenAt } = event.data;
          setPresence((all) => ({ ...all, [userId]: { online, lastSeenAt } }));
          return;
        }
        // A message from someone ends their "typing".
        if (event.type === "message.created" && event.conversation_id) {
          const author = event.data.message.author;
          if (author) stopTyping(event.conversation_id, author.id);
        }
        applyChatEvent(client, scope, meId, event);
      }),
      // Nothing is replayed after a gap: what is on screen is read again.
      live.onResume(() => void client.invalidateQueries({ queryKey: chatKeys(scope).all, refetchType: "active" })),
      clientSession().onSessionEnded(() => live.close()),
    ];

    return () => {
      for (const stop of stops) stop();
      for (const timer of timers.values()) clearTimeout(timer);
      live.close();
      if (connection.current === live) connection.current = null;
      setTyping({});
      // The listener is gone before `close`, so its "closed" never arrives: without this a person change (or /me
      // going away) would leave the old connection's "live" on screen.
      setStatus("connecting");
    };
  }, [client, scope, meId]);

  const openPanel = useCallback((target?: ChatPanelTarget) => setPanel({ open: true, target: target ?? null }), []);
  const closePanel = useCallback(() => setPanel((current) => ({ ...current, open: false })), []);
  const typingIn = useCallback((conversationId: string) => typing[conversationId] ?? [], [typing]);
  const sendTyping = useCallback((conversationId: string) => connection.current?.typing(conversationId), []);
  const presenceOf = useCallback(
    (person: ChatPerson) => {
      const heard = presence[person.id];
      return heard ?? { online: person.online, lastSeenAt: person.last_seen_at };
    },
    [presence],
  );

  const value = useMemo<ChatContextValue>(
    () => ({ api, status, panel, openPanel, closePanel, pageList, setPageList, typingIn, sendTyping, presenceOf, outbox }),
    [api, status, panel, openPanel, closePanel, pageList, typingIn, sendTyping, presenceOf, outbox],
  );

  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>;
}

export function useChat(): ChatContextValue {
  const value = useContext(ChatContext);
  if (!value) throw new Error("useChat needs a ChatProvider");
  return value;
}

/** Null outside a provider, for the shared Bell. */
export function useOptionalChat(): ChatContextValue | null {
  return useContext(ChatContext);
}
