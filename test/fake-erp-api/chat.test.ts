import { describe, expect, it } from "vitest";

import type { ChatEvent } from "../../src/lib/api/schema-types";

import type { Answer } from "./orders";
import type { ChatViewer } from "./chat";
import { ANA, CHAT_CONVERSATION_IDS } from "./chat-seed";
import { uuid } from "./orders-seed";
import { CLERK, FLOOR_WORKER, LAYERLINE_ID, LAYERLINE_OWNER,NORTHCAST_ID, PARTNER, PARTNER_TWO_SHOPS, STAFF } from "./seed";
import { createFakeState } from "./state";

const owner: ChatViewer = { userId: STAFF.id, kind: "staff", permissions: STAFF.permissions };
const clerk: ChatViewer = { userId: CLERK.id, kind: "staff", permissions: CLERK.permissions };
const nora: ChatViewer = { userId: PARTNER.id, kind: "partner", partnerId: NORTHCAST_ID, permissions: [] };
const ORDER_1048 = uuid("22222222", 1048);
const none = () => new URLSearchParams();

function must<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`expected an answer, got ${answer.status}`);
  return answer.body;
}

describe("fake chat store", () => {
  it("lists a partner's order room with no order, no customer and its jobs", () => {
    const { chat } = createFakeState();
    const rooms = must(chat.list(nora, none())).data;
    expect(rooms.map((room) => room.kind)).toEqual(["order_partner"]);
    const room = rooms[0]!;
    expect(room.order).toBeNull();
    expect(room.customer).toBeNull();
    expect(room.partner).toBeNull();
    expect(room.jobs![0]!.product!.name).toBe("Ring band");
    // Staff read the same room with its order, the workshop and the customer.
    const staffRoom = must(chat.get(owner, CHAT_CONVERSATION_IDS.northcast));
    expect(staffRoom.order).toEqual({ id: ORDER_1048, number: 1048 });
    expect(staffRoom.partner?.name).toBe("Northcast Foundry");
    expect(staffRoom.customer?.name).toBe("Luna Jewels");
  });

  it("gives a partner <#order> and no references for a staff order mention", () => {
    const { chat } = createFakeState();
    const asPartner = must(chat.history(nora, CHAT_CONVERSATION_IDS.northcast, none())).data.find((message) => message.body.includes("<#order"))!;
    expect(asPartner.body).toContain("<#order>");
    expect(asPartner.body).not.toContain(ORDER_1048);
    expect(asPartner.references).toEqual([]);
    const asStaff = must(chat.history(owner, CHAT_CONVERSATION_IDS.northcast, none())).data.find((message) => message.id === asPartner.id)!;
    expect(asStaff.body).toContain(`<#order:${ORDER_1048}>`);
    expect(asStaff.references).toEqual([{ type: "order", id: ORDER_1048, number: 1048 }]);
  });

  it("answers 404 to a partner reading the team room", () => {
    const { chat } = createFakeState();
    expect(chat.get(nora, CHAT_CONVERSATION_IDS.team)).toMatchObject({ ok: false, status: 404 });
    expect(chat.history(nora, CHAT_CONVERSATION_IDS.team, none())).toMatchObject({ ok: false, status: 404 });
    expect(chat.get(nora, CHAT_CONVERSATION_IDS.luna)).toMatchObject({ ok: false, status: 404 });
  });

  it("refuses a send in an ended job's room with 409 conversation_read_only, reason job_ended", () => {
    const { chat } = createFakeState();
    const room = must(chat.list(nora, none())).data[0]!;
    chat.endJob(room.jobs![0]!.group_id);
    expect(chat.send(nora, room.id, { body: "One more thing" })).toMatchObject({
      ok: false,
      status: 409,
      code: "conversation_read_only",
      extensions: { reason: "job_ended" },
    });
    // The room can still be read, and says why it can't be written in.
    expect(must(chat.get(nora, room.id))).toMatchObject({ read_only: true, read_only_reason: "job_ended" });
  });

  it("returns the first message with created false for a repeated client_message_id", () => {
    const { chat } = createFakeState();
    const clientMessageId = crypto.randomUUID();
    const first = must(chat.send(owner, CHAT_CONVERSATION_IDS.northcast, { body: "On its way", client_message_id: clientMessageId }));
    const again = must(chat.send(owner, CHAT_CONVERSATION_IDS.northcast, { body: "On its way", client_message_id: clientMessageId }));
    expect(first.created).toBe(true);
    expect(again.created).toBe(false);
    expect(again.message.id).toBe(first.message.id);
    const sent = must(chat.history(owner, CHAT_CONVERSATION_IDS.northcast, none())).data.filter((message) => message.client_message_id === clientMessageId);
    expect(sent).toHaveLength(1);
  });

  it("counts unread for staff after the partner writes, and zero after read", () => {
    const { chat } = createFakeState();
    expect(chat.totals(owner).messages).toBe(2);
    const newest = must(chat.history(owner, CHAT_CONVERSATION_IDS.northcast, none())).data[0]!;
    must(chat.read(owner, CHAT_CONVERSATION_IDS.northcast, newest.id));
    expect(chat.totals(owner).messages).toBe(0);
    // The room stays waiting for an answer until staff write in it.
    expect(chat.totals(owner)).toMatchObject({ unanswered: 1, waiting: 1 });
    must(chat.send(owner, CHAT_CONVERSATION_IDS.northcast, { body: "Thanks, noted" }));
    expect(chat.totals(owner)).toMatchObject({ unanswered: 0, waiting: 0 });
  });

  it("publishes message.created to every reader but not to a partner of another room", () => {
    const { chat } = createFakeState();
    const received: { userIds: string[]; event: ChatEvent }[] = [];
    chat.subscribe((userIds, event) => received.push({ userIds, event }));
    // Staff name the order in the room the workshop reads.
    must(chat.send(owner, CHAT_CONVERSATION_IDS.northcast, { body: `About <#order:${ORDER_1048}> please` }));
    const readers = received.filter(({ event }) => event.type === "message.created").flatMap(({ userIds }) => userIds);
    expect(readers).toContain(STAFF.id);
    expect(readers).toContain(PARTNER.id);
    expect(readers).not.toContain(LAYERLINE_OWNER.id);
    // A partner's copy never carries the order; staff's does.
    const copyFor = (id: string) => received.find(({ event, userIds }) => event.type === "message.created" && userIds.includes(id))!.event as Extract<ChatEvent, { type: "message.created" }>;
    const partnerCopy = copyFor(PARTNER.id);
    expect(partnerCopy.data.message.body).toBe("About <#order> please");
    expect(partnerCopy.data.message.references).toEqual([]);
    expect(JSON.stringify(partnerCopy)).not.toContain(ORDER_1048);
    expect(JSON.stringify(partnerCopy)).not.toContain("1048");
    const staffCopy = copyFor(STAFF.id);
    expect(staffCopy.data.message.body).toContain(`<#order:${ORDER_1048}>`);
    expect(staffCopy.data.message.references).toEqual([{ type: "order", id: ORDER_1048, number: 1048 }]);
    // Everyone who reads gets fresh totals.
    expect(received.some(({ event, userIds }) => event.type === "unread.changed" && userIds.includes(STAFF.id))).toBe(true);
  });

  it("sends unread.changed with a null organisation to staff and one event per workshop to a partner person", () => {
    const { chat } = createFakeState();
    const received: { userIds: string[]; event: ChatEvent }[] = [];
    chat.subscribe((userIds, event) => received.push({ userIds, event }));
    must(chat.send(owner, CHAT_CONVERSATION_IDS.northcast, { body: "Ready to cast?" }));
    const eventsFor = (id: string) =>
      received.filter(({ event, userIds }) => event.type === "unread.changed" && userIds.includes(id)).map(({ event }) => event as Extract<ChatEvent, { type: "unread.changed" }>);
    // Sam acts for both workshops: one event each, with that workshop's totals.
    const sam = eventsFor(PARTNER_TWO_SHOPS.id);
    expect(sam.map((event) => event.data.organisation_id)).toEqual([NORTHCAST_ID, LAYERLINE_ID]);
    for (const event of sam) {
      expect(event.data.totals).toEqual(chat.totals({ userId: PARTNER_TWO_SHOPS.id, kind: "partner", partnerId: event.data.organisation_id!, permissions: [] }));
    }
    expect(eventsFor(STAFF.id).map((event) => event.data.organisation_id)).toEqual([null]);
  });

  it("gives staff without order.read an order's id but no number in a live message", () => {
    const { chat } = createFakeState();
    const room = must(chat.direct(owner, FLOOR_WORKER.id)).conversation;
    const received: { userIds: string[]; event: ChatEvent }[] = [];
    chat.subscribe((userIds, event) => received.push({ userIds, event }));
    must(chat.send(owner, room.id, { body: `See <#order:${ORDER_1048}>` }));
    const copyFor = (id: string) => received.find(({ event, userIds }) => event.type === "message.created" && userIds.includes(id))!.event as Extract<ChatEvent, { type: "message.created" }>;
    expect(copyFor(FLOOR_WORKER.id).data.message.references).toEqual([{ type: "order", id: ORDER_1048, number: null }]);
    expect(copyFor(STAFF.id).data.message.references).toEqual([{ type: "order", id: ORDER_1048, number: 1048 }]);
  });

  it("sends new totals only to readers who list the conversation, the author left out outside partner rooms", () => {
    const { chat } = createFakeState();
    const received: { userIds: string[]; event: ChatEvent }[] = [];
    chat.subscribe((userIds, event) => received.push({ userIds, event }));
    const totalsTo = () => received.filter(({ event }) => event.type === "unread.changed").flatMap(({ userIds }) => userIds);

    // The team room: only the staff who follow it, not the author.
    must(chat.send(owner, CHAT_CONVERSATION_IDS.team, { body: "Morning all" }));
    expect(totalsTo()).not.toContain(STAFF.id);
    expect(totalsTo()).not.toContain(CLERK.id);

    // A partner room: the author too, and staff with chat.inbox who don't follow it.
    received.length = 0;
    must(chat.send(owner, CHAT_CONVERSATION_IDS.northcast, { body: "Ready to cast?" }));
    expect(totalsTo()).toEqual(expect.arrayContaining([STAFF.id, PARTNER.id, ANA.id]));
    expect(totalsTo()).not.toContain(CLERK.id);
  });

  it("refuses a list search longer than 100 characters", () => {
    const { chat } = createFakeState();
    expect(chat.list(owner, new URLSearchParams({ q: "x".repeat(101) }))).toMatchObject({ ok: false, status: 400 });
    expect(chat.list(owner, new URLSearchParams({ q: "x".repeat(100) })).ok).toBe(true);
  });

  it("refuses unanswered=true without chat.inbox with 403", () => {
    const { chat } = createFakeState();
    const params = new URLSearchParams({ unanswered: "true" });
    expect(chat.list(clerk, params)).toMatchObject({ ok: false, status: 403 });
    expect(chat.list(nora, params)).toMatchObject({ ok: false, status: 403 });
    const inbox = must(chat.list(owner, params)).data;
    expect(inbox.map((room) => room.id)).toEqual([CHAT_CONVERSATION_IDS.northcast]);
    expect(inbox[0]!.unanswered).toBe(true);
  });
});
