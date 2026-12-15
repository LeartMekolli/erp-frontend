import { describe, expect, it } from "vitest";

import type { PartnerRole } from "@/lib/api/schema-types";

import { partnerDestination, partnerSubjectHref } from "./subject-href";

const owner = (): PartnerRole => "owner";
const member = (): PartnerRole => "member";

describe("partnerSubjectHref", () => {
  it("opens the job a notice is for", () => {
    expect(
      partnerSubjectHref({ subject: { type: "job_assignment", id: "a1" }, job: { id: "g1", partner_id: "p2" }, payout: null, chat: null }, "p1", owner),
    ).toBe("/partner-portal/p2/jobs/g1");
  });

  it("opens Jobs for a notice with no job", () => {
    expect(partnerSubjectHref({ subject: { type: "job_assignment", id: "a1" }, job: null, payout: null, chat: null }, "p1", owner)).toBe(
      "/partner-portal/p1/jobs",
    );
  });

  it("opens the paid workshop's earnings", () => {
    const roles: Record<string, PartnerRole> = { p1: "member", p2: "admin" };
    expect(
      partnerSubjectHref({ subject: { type: "payout", id: "o1" }, job: null, payout: { id: "o1", partner_id: "p2" }, chat: null }, "p1", (id) => roles[id]),
    ).toBe("/partner-portal/p2/earnings");
  });

  it("doesn't link a member's old payout notice", () => {
    expect(
      partnerSubjectHref({ subject: { type: "payout", id: "o1" }, job: null, payout: { id: "o1", partner_id: "p1" }, chat: null }, "p1", member),
    ).toBeNull();
    expect(
      partnerSubjectHref({ subject: { type: "payout", id: "o1" }, job: null, payout: { id: "o1", partner_id: "p1" }, chat: null }, "p1", () => undefined),
    ).toBeNull();
  });

  it("maps a chat notice to the chat page of the workshop it names", () => {
    const about = { subject: { type: "message", id: "m1" }, job: null, payout: null };
    expect(partnerSubjectHref({ ...about, chat: { conversation_id: "c1", message_id: "m1", thread_root_id: null, partner_id: "p1" } }, "p1", owner)).toBe(
      "/partner-portal/p1/chat/c1",
    );
    expect(partnerSubjectHref({ ...about, chat: { conversation_id: "c2", message_id: "m1", thread_root_id: null, partner_id: "p2" } }, "p1", owner)).toBe(
      "/partner-portal/p2/chat/c2",
    );
  });

  it("uses the workshop in use for a notice raised before erp-api named one", () => {
    const about = { subject: { type: "message", id: "m1" }, job: null, payout: null };
    expect(partnerSubjectHref({ ...about, chat: { conversation_id: "c1", message_id: "m1", thread_root_id: null, partner_id: null } }, "p1", owner)).toBe(
      "/partner-portal/p1/chat/c1",
    );
  });

  it("opens a plain chat notice in the panel and a thread reply on the chat page", () => {
    const about = { subject: { type: "message", id: "m1" }, job: null, payout: null };
    expect(partnerDestination({ ...about, chat: { conversation_id: "c1", message_id: "m1", thread_root_id: null, partner_id: "p1" } }, "p1", owner)).toEqual({
      href: "/partner-portal/p1/chat/c1",
      chat: { conversationId: "c1", messageId: "m1" },
    });
    expect(partnerDestination({ ...about, chat: { conversation_id: "c1", message_id: "m2", thread_root_id: "m1", partner_id: "p1" } }, "p1", owner)).toEqual({
      href: "/partner-portal/p1/chat/c1",
      note: { chatThread: "m1" },
    });
  });

  it("takes a notice for another workshop to that workshop's chat page, not the panel", () => {
    const about = { subject: { type: "message", id: "m1" }, job: null, payout: null };
    expect(partnerDestination({ ...about, chat: { conversation_id: "c2", message_id: "m1", thread_root_id: null, partner_id: "p2" } }, "p1", owner)).toEqual({
      href: "/partner-portal/p2/chat/c2",
      note: { chatMessage: "m1" },
    });
    expect(partnerDestination({ ...about, chat: { conversation_id: "c2", message_id: "m2", thread_root_id: "m1", partner_id: "p2" } }, "p1", owner)).toEqual({
      href: "/partner-portal/p2/chat/c2",
      note: { chatThread: "m1" },
    });
  });

  it("opens nothing else", () => {
    expect(partnerSubjectHref({ subject: { type: "payout", id: "a1" }, job: null, payout: null, chat: null }, "p1", owner)).toBeNull();
  });
});
