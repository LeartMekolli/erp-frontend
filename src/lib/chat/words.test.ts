import { describe, expect, it } from "vitest";

import type { ChatConversation, ChatMessage, ChatPerson } from "./types";
import { conversationAbout, conversationName, readersLine, readOnlyLine, systemLine } from "./words";

const WORKSPACE = "Demo Studio";

function person(kind: ChatPerson["kind"], name: string): ChatPerson {
  return { id: `${kind}-${name}`, kind, name, active: true, online: false, last_seen_at: null };
}

function conversation(over: Partial<ChatConversation>): ChatConversation {
  return {
    id: "c1",
    kind: "order_team",
    title: null,
    order: { id: "o1", number: 1042 },
    partner: null,
    customer: { id: "u1", name: "Luna Jewels" },
    jobs: null,
    participants: [],
    other_person: null,
    members: [],
    last_message: null,
    unread_count: 0,
    mention_count: 0,
    following: null,
    muted_until: null,
    archived: false,
    read_only: false,
    read_only_reason: null,
    unanswered: false,
    can_remove_members: false,
    last_activity_at: "2026-12-13T10:00:00.000Z",
    ...over,
  };
}

const northcast = { id: "p1", name: "Northcast Foundry" };
const jobs = [
  { group_id: "g1", product: { name: "Signet ring" }, quantity: 4 },
  { group_id: "g2", product: { name: "Band" }, quantity: 2 },
];

function system(over: Partial<NonNullable<ChatMessage["system"]>>): ChatMessage {
  return {
    kind: "system",
    system: { event: "group_created", actor_name: "Ben", subject_name: null, old_title: null, new_title: null, ...over },
  } as ChatMessage;
}

describe("conversationName", () => {
  it("names each staff conversation by its kind", () => {
    expect(conversationName(conversation({ kind: "order_team" }), "staff", WORKSPACE)).toBe("Team");
    expect(conversationName(conversation({ kind: "order_partner", partner: northcast }), "staff", WORKSPACE)).toBe("Northcast Foundry");
    expect(conversationName(conversation({ kind: "order_customer" }), "staff", WORKSPACE)).toBe("Luna Jewels");
    expect(conversationName(conversation({ kind: "direct", other_person: person("staff", "Ana Ruiz") }), "staff", WORKSPACE)).toBe("Ana Ruiz");
    expect(conversationName(conversation({ kind: "group", title: "Casting floor" }), "staff", WORKSPACE)).toBe("Casting floor");
  });

  it("names a partner's order conversations after the workspace and a direct after the other person", () => {
    expect(conversationName(conversation({ kind: "order_partner", order: null, customer: null }), "partner", WORKSPACE)).toBe(WORKSPACE);
    expect(conversationName(conversation({ kind: "order_team", order: null, customer: null }), "partner", WORKSPACE)).toBe(WORKSPACE);
    expect(conversationName(conversation({ kind: "direct", other_person: person("staff", "Ana Ruiz") }), "partner", WORKSPACE)).toBe("Ana Ruiz");
  });
});

describe("conversationAbout", () => {
  it("gives staff the order number and the customer", () => {
    expect(conversationAbout(conversation({ kind: "order_customer" }), "staff")).toBe("#1042 · Luna Jewels");
    expect(conversationAbout(conversation({ kind: "order_team", customer: null }), "staff")).toBe("#1042");
  });

  it("gives a partner the job, jobs joined by commas, and plain Job without a product", () => {
    const room = conversation({ kind: "order_partner", order: null, customer: null, jobs });
    expect(conversationAbout(room, "partner")).toBe("Job · Signet ring × 4, Band × 2");
    expect(conversationAbout({ ...room, jobs: [{ group_id: "g", product: null, quantity: 1 }] }, "partner")).toBe("Job");
  });

  it("has nothing for a direct message or a group", () => {
    expect(conversationAbout(conversation({ kind: "direct" }), "staff")).toBeNull();
    expect(conversationAbout(conversation({ kind: "group", title: "Casting floor" }), "staff")).toBeNull();
    expect(conversationAbout(conversation({ kind: "direct" }), "partner")).toBeNull();
  });

  it("never names an order for a partner", () => {
    // A conversation that wrongly carries order and customer data: the partner's words must not show it.
    const leaky = conversation({ kind: "order_partner", partner: northcast, jobs });
    const words = [conversationName(leaky, "partner", WORKSPACE), conversationAbout(leaky, "partner"), readersLine(leaky, "partner", WORKSPACE)].join(" ");
    expect(words).not.toContain("1042");
    expect(words).not.toContain("Luna Jewels");
    expect(conversationAbout(conversation({ kind: "order_team" }), "partner")).toBeNull();
    expect(conversationAbout(conversation({ kind: "order_customer" }), "partner")).toBeNull();
  });
});

describe("readersLine", () => {
  it("says only staff for the team, groups and staff-only directs", () => {
    expect(readersLine(conversation({ kind: "order_team" }), "staff", WORKSPACE)).toBe("Only staff will read this");
    expect(readersLine(conversation({ kind: "group" }), "staff", WORKSPACE)).toBe("Only staff will read this");
    expect(readersLine(conversation({ kind: "direct", other_person: person("staff", "Ana Ruiz") }), "staff", WORKSPACE)).toBe("Only staff will read this");
  });

  it("names the partner or the customer who will read it", () => {
    expect(readersLine(conversation({ kind: "order_partner", partner: northcast }), "staff", WORKSPACE)).toBe("Northcast Foundry will read this");
    expect(readersLine(conversation({ kind: "order_customer" }), "staff", WORKSPACE)).toBe("Luna Jewels will read this");
    expect(readersLine(conversation({ kind: "direct", other_person: person("partner", "Pia Northcast") }), "staff", WORKSPACE)).toBe("Pia Northcast will read this");
  });

  it("names the workspace for a partner", () => {
    expect(readersLine(conversation({ kind: "order_partner", order: null, customer: null }), "partner", WORKSPACE)).toBe("Demo Studio will read this");
  });
});

describe("readOnlyLine", () => {
  it("words each reason", () => {
    expect(readOnlyLine("job_ended")).toBe("You can read this, but no longer write in it: the job moved on.");
    expect(readOnlyLine("left_group")).toBe("You left this group. You can read what was said before.");
    expect(readOnlyLine("group_closed")).toBe("This group is closed.");
    expect(readOnlyLine("person_inactive", "Ana Ruiz")).toBe("Ana Ruiz is inactive, so you can't write here.");
  });
});

describe("systemLine", () => {
  it("words every event", () => {
    expect(systemLine(system({ event: "group_created" }))).toBe("Ben created the group");
    expect(systemLine(system({ event: "renamed", new_title: "Casting floor" }))).toBe("Ben renamed the group to Casting floor");
    expect(systemLine(system({ event: "member_added", subject_name: "Ana Kovač" }))).toBe("Ben added Ana Kovač");
    expect(systemLine(system({ event: "member_removed", subject_name: "Ana" }))).toBe("Ben removed Ana");
    expect(systemLine(system({ event: "member_left", actor_name: "Ana", subject_name: null }))).toBe("Ana left the group");
    expect(systemLine(system({ event: "member_left", actor_name: "Ben", subject_name: "Ana" }))).toBe("Ana left the group");
  });

  it("falls back to Someone and someone for people who no longer exist", () => {
    expect(systemLine(system({ event: "member_added", actor_name: null, subject_name: null }))).toBe("Someone added someone");
  });
});
