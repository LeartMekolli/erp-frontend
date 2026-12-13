import { act, screen, waitFor } from "@testing-library/react";
import { useMemo, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useMe } from "@/components/session/session-gate";

import { memoryChatSocket, type MemoryChatSocket } from "../../../test/chat-socket";
import { ANA, CHAT_CONVERSATION_IDS } from "../../../test/fake-erp-api/chat-seed";
import { STAFF } from "../../../test/fake-erp-api/seed";
import { fakeState } from "../../../test/fake-erp-api/state";
import { renderAs } from "../../../test/render";
import { staffChatApi } from "../chat-api/staff";
import { clientSession, type SignOutReason } from "../session/client-session";

import type { ChatApi } from "./chat-api";
import { chatKeys } from "./keys";
import { ChatProvider, useChat } from "./provider";
import { useUnreadTotals } from "./queries";
import type { ChatEvent, ChatScope } from "./types";

type Listener = (...args: unknown[]) => void;

/** The sockets the provider opened, and what each was told to listen to, so a test can play server events by hand. */
function socketRecorder() {
  const sockets: { socket: MemoryChatSocket; listeners: Map<string, Listener[]> }[] = [];
  return {
    sockets,
    open(auth: { token: string }) {
      const socket = memoryChatSocket(auth.token);
      const listeners = new Map<string, Listener[]>();
      const on = socket.on.bind(socket);
      socket.on = (event, listener) => {
        listeners.set(event, [...(listeners.get(event) ?? []), listener]);
        on(event, listener);
      };
      sockets.push({ socket, listeners });
      return socket;
    },
    /** The server sends `event` on the newest socket. */
    play(event: ChatEvent) {
      const last = sockets[sockets.length - 1]!;
      for (const listener of last.listeners.get("event") ?? []) listener(event);
    },
  };
}

function Probe() {
  const chat = useChat();
  const { data: totals } = useUnreadTotals(chat.api);
  const typing = chat.typingIn(CHAT_CONVERSATION_IDS.team).map((person) => person.name);
  return (
    <>
      <p>Status: {chat.status}</p>
      <p>Unread: {totals ? totals.messages : "none"}</p>
      <p>Typing: {typing.join(", ") || "nobody"}</p>
    </>
  );
}

function Harness({ open, wrap }: { open: (auth: { token: string }) => MemoryChatSocket; wrap?: (api: ChatApi) => ChatApi }) {
  const { data: me } = useMe();
  const api = useMemo(() => {
    const base = staffChatApi(me);
    return wrap ? wrap(base) : base;
  }, [me, wrap]);
  return (
    <ChatProvider api={api} open={open}>
      <Probe />
    </ChatProvider>
  );
}

const typingEvent = (userId: string, name: string): ChatEvent => ({
  type: "typing",
  conversation_id: CHAT_CONVERSATION_IDS.team,
  data: { user_id: userId, name, expires_in_ms: 6000 },
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("ChatProvider", () => {
  it("sets the totals from unread.changed", async () => {
    const recorder = socketRecorder();
    renderAs(STAFF, <Harness open={recorder.open} />);
    await screen.findByText("Status: live");
    const before = Number((await screen.findByText(/^Unread: \d+$/)).textContent!.replace("Unread: ", ""));

    act(() => {
      fakeState().chat.sendAs(ANA.id, CHAT_CONVERSATION_IDS.team, { body: "Is the ring band done?" });
    });

    await screen.findByText(`Unread: ${before + 1}`);
  });

  it("shows a partner typing for 6 seconds", async () => {
    const recorder = socketRecorder();
    renderAs(STAFF, <Harness open={recorder.open} />);
    await screen.findByText("Status: live");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    act(() => recorder.play(typingEvent(ANA.id, "Ana Ruiz")));
    expect(screen.getByText("Typing: Ana Ruiz")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(5_999);
    });
    expect(screen.getByText("Typing: Ana Ruiz")).toBeInTheDocument();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByText("Typing: nobody")).toBeInTheDocument();
  });

  it("never shows me typing", async () => {
    const recorder = socketRecorder();
    renderAs(STAFF, <Harness open={recorder.open} />);
    await screen.findByText("Status: live");

    act(() => recorder.play(typingEvent(STAFF.id, STAFF.name)));
    expect(screen.getByText("Typing: nobody")).toBeInTheDocument();
  });

  it("refetches active chat queries after a reconnect", async () => {
    const recorder = socketRecorder();
    const totals = vi.fn<ChatApi["totals"]>();
    const wrap = (api: ChatApi): ChatApi => {
      totals.mockImplementation(() => api.totals());
      return { ...api, totals };
    };
    renderAs(STAFF, <Harness open={recorder.open} wrap={wrap} />);
    await screen.findByText("Status: live");
    await screen.findByText(/^Unread: \d+$/);
    const before = totals.mock.calls.length;

    // The backoff before the retry is a real wait: play it on fake timers.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    await act(async () => {
      recorder.sockets[0]!.socket.drop();
      await vi.advanceTimersByTimeAsync(2_000);
    });
    vi.useRealTimers();

    await waitFor(() => expect(totals.mock.calls.length).toBeGreaterThan(before));
    expect(recorder.sockets).toHaveLength(2);
  });

  it("closes the connection when the session ends", async () => {
    let end: ((reason: SignOutReason) => void) | undefined;
    vi.spyOn(clientSession(), "onSessionEnded").mockImplementation((listener) => {
      end = listener;
      return () => {};
    });
    const recorder = socketRecorder();
    renderAs(STAFF, <Harness open={recorder.open} />);
    await screen.findByText("Status: live");

    act(() => end!("signed-out"));

    await screen.findByText("Status: closed");
    expect(recorder.sockets.every((entry) => !entry.socket.ready)).toBe(true);
  });

  it("closes the old socket and opens a new one when the workshop changes", async () => {
    const recorder = socketRecorder();
    function Switching() {
      const { data: me } = useMe();
      const [scope, setScope] = useState<ChatScope>("partner:northcast");
      const api = useMemo(() => ({ ...staffChatApi(me), scope }), [me, scope]);
      return (
        <ChatProvider api={api} open={recorder.open}>
          <button onClick={() => setScope("partner:layerline")}>Switch workshop</button>
          <Probe />
        </ChatProvider>
      );
    }
    const { client } = renderAs(STAFF, <Switching />);
    await screen.findByText("Status: live");
    expect(recorder.sockets).toHaveLength(1);

    await act(async () => screen.getByRole("button", { name: "Switch workshop" }).click());

    await waitFor(() => expect(recorder.sockets).toHaveLength(2));
    expect(recorder.sockets[0]!.socket.ready).toBe(false);
    await screen.findByText("Status: live");

    // The first socket's late events reach nothing (its generation is over), so the screen doesn't show them.
    const oldListeners = recorder.sockets[0]!.listeners.get("event") ?? [];
    act(() => {
      for (const listener of oldListeners) listener(typingEvent(ANA.id, "Ana Ruiz"));
    });
    expect(screen.getByText("Typing: nobody")).toBeInTheDocument();
    // Each workshop reads and writes its own cache keys.
    await waitFor(() => expect(client.getQueryData(chatKeys("partner:layerline").totals)).toBeDefined());
    expect(chatKeys("partner:layerline").totals).not.toEqual(chatKeys("partner:northcast").totals);
  });

  it("closes its socket when it unmounts, and keeps one socket while it lives", async () => {
    const recorder = socketRecorder();
    const { unmount } = renderAs(STAFF, <Harness open={recorder.open} />);
    await screen.findByText("Status: live");
    expect(recorder.sockets).toHaveLength(1);

    unmount();
    expect(recorder.sockets[0]!.socket.ready).toBe(false);
  });
});
