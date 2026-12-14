import { describe, expect, it } from "vitest";

import type { ChatConversation, ChatEvent, ChatMessage, ChatUnreadTotals } from "../../src/lib/api/schema-types";
import { memoryChatSocket } from "../chat-socket";

import { CHAT_CONVERSATION_IDS } from "./chat-seed";
import { RING_BAND_JOB_ID, RING_OFFER_ID } from "./partner-jobs";
import { FAKE_API_URL, FAKE_PASSWORD, NORTHCAST_ID, PARTNER, STAFF, WORKSPACE, type FakeUser } from "./seed";
import { fakeState } from "./state";

/** An access token for `user`, as the sign-in gives it. */
function tokenOf(user: FakeUser): string {
  const tokens = fakeState().login(WORKSPACE, user.email, FAKE_PASSWORD);
  if ("status" in tokens) throw new Error(`fake login failed for ${user.email}`);
  return tokens.access_token;
}

function call(path: string, token: string, init: { method?: string; body?: unknown } = {}) {
  return fetch(`${FAKE_API_URL}${path}`, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "content-type": "application/json" }) },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
}

describe("fake chat routes", () => {
  it("answers GET /chat/unread for staff with the seeded totals", async () => {
    const res = await call("/chat/unread", tokenOf(STAFF));
    expect(res.status).toBe(200);
    const totals = (await res.json()) as ChatUnreadTotals;
    // The two Northcast messages staff have not read (`chat.test.ts`).
    expect(totals.messages).toBe(2);
    expect(totals).toEqual(fakeState().chat.totals({ userId: STAFF.id, kind: "staff", permissions: STAFF.permissions }));
  });

  it("answers 403 to a partner token on /chat/conversations", async () => {
    // erp-api `messages.service.ts:158`: the staff routes are for staff.
    const res = await call("/chat/conversations", tokenOf(PARTNER));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ status: 403, detail: "This route is for staff" });
  });

  it("answers 201 then 200 for the same client_message_id", async () => {
    const token = tokenOf(STAFF);
    const body = { body: "Casting starts tomorrow.", client_message_id: "7d1f6a52-3c1e-4c1b-9b7a-2f3e4d5c6b7a" };
    const path = `/chat/conversations/${CHAT_CONVERSATION_IDS.team}/messages`;
    const first = await call(path, token, { method: "POST", body });
    expect(first.status).toBe(201);
    const created = (await first.json()) as ChatMessage;
    const again = await call(path, token, { method: "POST", body });
    expect(again.status).toBe(200);
    expect(((await again.json()) as ChatMessage).id).toBe(created.id);
  });

  it("serves the partner's job conversation and 404 for an offered-only job", async () => {
    const token = tokenOf(PARTNER);
    const partnerPath = `/partner-portal/partners/${NORTHCAST_ID}`;
    const held = await call(`${partnerPath}/jobs/${RING_BAND_JOB_ID}/conversation`, token);
    expect(held.status).toBe(200);
    const room = (await held.json()) as ChatConversation;
    expect(room.kind).toBe("order_partner");
    expect(room.order).toBeNull();
    expect(room.customer).toBeNull();
    expect(room.jobs?.[0]?.product?.name).toBe("Ring band");
    // The room is the one the partner's list has.
    const list = await call(`${partnerPath}/chat/conversations`, token);
    expect(((await list.json()) as { data: ChatConversation[] }).data.map((one) => one.id)).toContain(room.id);

    const offered = await call(`${partnerPath}/jobs/${RING_OFFER_ID}/conversation`, token);
    expect(offered.status).toBe(404);
  });
});

describe("memoryChatSocket", () => {
  it("memoryChatSocket delivers message.created after ready", async () => {
    const socket = memoryChatSocket(tokenOf(STAFF));
    const events: ChatEvent[] = [];
    socket.on("event", (event) => events.push(event as ChatEvent));
    const ready = new Promise<unknown>((resolve) => socket.on("ready", resolve));

    expect(socket.ready).toBe(false);
    socket.connect();
    expect(await ready).toEqual({ user_id: STAFF.id });
    expect(socket.ready).toBe(true);
    expect(events).toEqual([]);

    fakeState().chat.sendAs(PARTNER.id, CHAT_CONVERSATION_IDS.northcast, { body: "Wax patterns are done." });
    expect(events.map((event) => event.type)).toContain("message.created");
    const created = events.find((event) => event.type === "message.created");
    expect(created?.conversation_id).toBe(CHAT_CONVERSATION_IDS.northcast);

    // Once dropped, it hears nothing more.
    socket.drop();
    const count = events.length;
    fakeState().chat.sendAs(PARTNER.id, CHAT_CONVERSATION_IDS.northcast, { body: "Anyone there?" });
    expect(events).toHaveLength(count);
    socket.disconnect();
  });
});
