import { describe, expect, it } from "vitest";

import type { Role, StaffInvitation } from "@/lib/api/schema-types";

import { EMAIL_STATUS, firstName, heldSkillText, permissionNames, roleCountsText, roleName, timeLeftText } from "./labels";

const TODAY = "2026-11-27";

describe("firstName", () => {
  it("takes the first word", () => {
    expect(firstName("Dren Krasniqi")).toBe("Dren");
    expect(firstName("  Era  ")).toBe("Era");
    expect(firstName("Madonna")).toBe("Madonna");
  });
});

describe("roleName", () => {
  it("capitalises a built-in role and leaves a custom one as it is", () => {
    expect(roleName({ name: "owner", is_system: true })).toBe("Owner");
    expect(roleName({ name: "member", is_system: true })).toBe("Member");
    expect(roleName({ name: "accountant", is_system: true })).toBe("Accountant");
    expect(roleName({ name: "production lead", is_system: false })).toBe("production lead");
    expect(roleName({ name: "Sales desk", is_system: false })).toBe("Sales desk");
  });
});

describe("heldSkillText", () => {
  it("says when a skill ends", () => {
    expect(heldSkillText({ expires_on: "2027-03-03", expired: false }, TODAY)).toEqual({
      text: "Until 3 Mar 2027",
      tone: "plain",
    });
  });

  it("says there is no end date", () => {
    expect(heldSkillText({ expires_on: null, expired: false }, TODAY)).toEqual({ text: "No end date", tone: "plain" });
  });

  it("warns within 30 days, the 30th included, and not a day later", () => {
    expect(heldSkillText({ expires_on: "2026-12-03", expired: false }, TODAY)).toEqual({
      text: "Runs out 3 Dec",
      tone: "warn",
    });
    expect(heldSkillText({ expires_on: "2026-11-27", expired: false }, TODAY).text).toBe("Runs out 27 Nov");
    expect(heldSkillText({ expires_on: "2026-12-27", expired: false }, TODAY).text).toBe("Runs out 27 Dec");
    expect(heldSkillText({ expires_on: "2026-12-28", expired: false }, TODAY).text).toBe("Until 28 Dec 2026");
  });

  it("calls an expired skill Expired", () => {
    expect(heldSkillText({ expires_on: "2026-11-20", expired: true }, TODAY)).toEqual({
      text: "Expired",
      tone: "late",
    });
  });
});

describe("timeLeftText", () => {
  const NOW = Date.parse("2026-11-28T10:00:00Z");
  const DAY = 86_400_000;
  const invitation = (over: Partial<StaffInvitation>): StaffInvitation =>
    ({
      id: "i1",
      email: "a@example.test",
      role: { id: "r1", name: "member" },
      invited_by: null,
      status: "waiting",
      created_at: new Date(NOW).toISOString(),
      expires_at: new Date(NOW + 7 * DAY).toISOString(),
      email_status: "sent",
      ...over,
    }) as StaffInvitation;

  it("counts the days left", () => {
    expect(timeLeftText(invitation({}), NOW, "UTC")).toEqual({ text: "7 days left", tone: "plain" });
    expect(timeLeftText(invitation({ expires_at: new Date(NOW + DAY).toISOString() }), NOW, "UTC")).toEqual({
      text: "1 day left",
      tone: "plain",
    });
  });

  it("says Ends today for the rest of today", () => {
    expect(timeLeftText(invitation({ expires_at: "2026-11-28T23:59:59Z" }), NOW, "UTC")).toEqual({
      text: "Ends today",
      tone: "warn",
    });
  });

  it("counts days in the workspace's zone", () => {
    // 23:00 UTC on the 28th is already the 29th in Pristina (UTC+1), so it ends tomorrow there.
    expect(timeLeftText(invitation({ expires_at: "2026-11-28T23:00:00Z" }), NOW, "Europe/Belgrade")).toEqual({
      text: "1 day left",
      tone: "plain",
    });
  });

  it("calls an expired invitation Expired", () => {
    expect(timeLeftText(invitation({ status: "expired" }), NOW, "UTC")).toEqual({ text: "Expired", tone: "warn" });
    expect(timeLeftText(invitation({ expires_at: new Date(NOW - 1000).toISOString() }), NOW, "UTC").text).toBe(
      "Expired",
    );
  });
});

describe("EMAIL_STATUS", () => {
  it("words each state", () => {
    expect(EMAIL_STATUS.sending.label).toBe("Sending");
    expect(EMAIL_STATUS.sent.label).toBe("Sent");
    expect(EMAIL_STATUS.failed).toEqual({ label: "Not sent", dot: "late" });
    expect(EMAIL_STATUS.none).toEqual({ label: "No email", dot: "hollow" });
  });
});

describe("roleCountsText", () => {
  const counts = (members_count: number, invitations_count: number) =>
    ({ members_count, invitations_count }) as Role;

  it("counts people and invitations", () => {
    expect(roleCountsText(counts(3, 1))).toBe("3 people and 1 invitation");
    expect(roleCountsText(counts(1, 2))).toBe("1 person and 2 invitations");
  });

  it("names only the one that is there", () => {
    expect(roleCountsText(counts(3, 0))).toBe("3 people");
    expect(roleCountsText(counts(1, 0))).toBe("1 person");
    expect(roleCountsText(counts(0, 1))).toBe("1 invitation");
  });

  it("says Nobody for none", () => {
    expect(roleCountsText(counts(0, 0))).toBe("Nobody");
  });
});

describe("permissionNames", () => {
  const catalogue = [
    { key: "template.read", name: "View templates" },
    { key: "payment.read", name: "View payments" },
    { key: "payment.refund", name: "Refund payments" },
    { key: "payment.payout", name: "Pay out partners" },
  ];

  it("names them in the catalogue's order, joined with and", () => {
    expect(permissionNames(["payment.read"], catalogue)).toBe("View payments");
    expect(permissionNames(["payment.read", "template.read"], catalogue)).toBe("View templates and View payments");
    expect(permissionNames(["payment.refund", "payment.read", "template.read"], catalogue)).toBe("View templates, View payments and Refund payments");
  });

  it("names three and counts the rest, a key it has no name for included", () => {
    expect(permissionNames(["payment.payout", "payment.refund", "payment.read", "template.read"], catalogue)).toBe(
      "View templates, View payments, Refund payments and 1 more",
    );
    expect(permissionNames(["payment.read", "made.up"], catalogue)).toBe("View payments and 1 more");
  });

  it("is null without the catalogue or any name, so no code key shows", () => {
    expect(permissionNames(["payment.read"], undefined)).toBeNull();
    expect(permissionNames(["made.up"], catalogue)).toBeNull();
    expect(permissionNames([], catalogue)).toBeNull();
  });
});
