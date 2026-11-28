import { describe, expect, it } from "vitest";

import type { Role, Skill, StaffInvitation, StaffUser } from "../../src/lib/api/schema-types";

import { INVITED_EMAILS, createPeopleStore } from "./people";
import type { Answer, Page } from "./orders";
import { PERMISSION_CATALOGUE } from "./permission-catalogue";
import {
  ACCOUNTANT_ROLE_ID,
  ARTA_ID,
  ASSEMBLY_SKILL_ID,
  BEKIM_ID,
  CASTING_SKILL_ID,
  CUSTOMER,
  DREN_ID,
  ENGRAVING_SKILL_ID,
  ERA_ID,
  FINAL_QC_SKILL_ID,
  FINANCE_ROLE_ID,
  GRANIT_ID,
  LEAD_ROLE_ID,
  LIRA_ID,
  MEMBER_ROLE_ID,
  OWNER_ROLE_ID,
  PARTNER,
  PEOPLE_ADMIN,
  POLISHING_SKILL_ID,
  SALES_ROLE_ID,
  STAFF,
  USERS,
} from "./seed";

/** Saturday 28 November 2026, 10:00 UTC: the demo workspace's zone is UTC. */
const NOW = Date.parse("2026-11-28T10:00:00Z");

function store() {
  return createPeopleStore(
    () => NOW,
    USERS.map(({ id, email, name, kind }) => ({ id, email, name, kind })),
  );
}

function ok<T>(answer: Answer<T>): T {
  if (!answer.ok) throw new Error(`expected a body, got ${answer.status}`);
  return answer.body;
}

const users = (s: ReturnType<typeof store>, query: Record<string, string | number> = {}) => ok<Page<StaffUser>>(s.listUsers(query));
const invitations = (s: ReturnType<typeof store>, query: Record<string, string> = {}) => ok<Page<StaffInvitation>>(s.listInvitations(query));
const roles = (s: ReturnType<typeof store>) => ok<{ data: Role[] }>(s.listRoles()).data;
const skills = (s: ReturnType<typeof store>, includeArchived = false) => ok<{ data: Skill[] }>(s.listSkills(includeArchived)).data;
const named = <T extends { name: string }>(items: T[], name: string) => items.find((item) => item.name === name)!;
const emailsOf = (page: Page<StaffInvitation>) => page.data.map((invitation) => invitation.email);

/** A person's skills as `PUT /users/{id}/skills` takes them: what they hold now. */
const held = (s: ReturnType<typeof store>, id: string) =>
  ok(s.userSkills(id)).data.map((skill) => ({ skill_id: skill.skill.id, expires_on: skill.expires_on }));

describe("fake erp-api people", () => {
  describe("users", () => {
    it("lists active and deactivated people, newest first", () => {
      const page = users(store());
      expect(page.data.map((user) => user.name)).toEqual([
        "Dren Krasniqi",
        "Bekim Gashi-Rexhepi Shala",
        "Era Morina",
        "Arta Leka",
        "Lira Hoxha",
        "Granit Thaqi",
        "Dana",
      ]);
      expect(page.next_cursor).toBeNull();
      expect(page.data.find((user) => user.id === GRANIT_ID)?.status).toBe("deactivated");
    });

    it("shows each person's roles and skills as erp-api words them", () => {
      const page = users(store());
      const dren = page.data.find((user) => user.id === DREN_ID)!;
      expect(dren).toMatchObject({
        email: "dren@demo.example.test",
        created_at: "2026-11-12T09:30:00.000Z",
        roles: [{ id: LEAD_ROLE_ID, name: "Production lead", is_system: false }],
        skills: [
          { name: "Casting", expires_on: "2027-03-03", expired: false, archived: false },
          { name: "Final QC", expires_on: null, expired: false, archived: false },
          { name: "Polishing", expires_on: "2026-12-04", expired: false, archived: false },
        ],
      });
      const bekim = page.data.find((user) => user.id === BEKIM_ID)!;
      expect(bekim.roles.map((role) => role.name)).toEqual(["member", "Sales desk"]);
      expect(bekim.skills.find((skill) => skill.name === "Final QC")).toMatchObject({ expired: true });
      expect(bekim.skills.find((skill) => skill.name === "Engraving")).toMatchObject({ archived: true });
      expect(page.data.find((user) => user.id === STAFF.id)?.roles).toEqual([{ id: OWNER_ROLE_ID, name: "owner", is_system: true }]);
    });

    it("leaves out the deactivated with status active, and the active with status deactivated", () => {
      const s = store();
      expect(users(s, { status: "active" }).data.map((user) => user.id)).not.toContain(GRANIT_ID);
      expect(users(s, { status: "deactivated" }).data.map((user) => user.id)).toEqual([GRANIT_ID]);
    });

    it("searches name and email, in any case", () => {
      const s = store();
      expect(users(s, { q: "DREN" }).data.map((user) => user.id)).toEqual([DREN_ID]);
      expect(users(s, { q: "  rexhepi " }).data.map((user) => user.id)).toEqual([BEKIM_ID]);
      expect(users(s, { q: "nobody" }).data).toEqual([]);
    });

    it("refuses a search of 101 characters, an unknown status, a bad limit and a key it doesn't know", () => {
      const s = store();
      expect(s.listUsers({ q: "x".repeat(101) })).toMatchObject({ ok: false, status: 400, errors: [{ path: "q" }] });
      expect(s.listUsers({ q: "   " })).toMatchObject({ ok: false, status: 400, errors: [{ path: "q" }] });
      expect(s.listUsers({ status: "gone" })).toMatchObject({ ok: false, status: 400, errors: [{ path: "status" }] });
      expect(s.listUsers({ limit: 201 })).toMatchObject({ ok: false, status: 400, errors: [{ path: "limit" }] });
      expect(s.listUsers({ colour: "red" })).toMatchObject({ ok: false, status: 400, errors: [{ path: "colour" }] });
    });

    it("pages with an opaque cursor", () => {
      const s = store();
      const first = users(s, { limit: 3 });
      expect(first.data).toHaveLength(3);
      expect(first.next_cursor).not.toBeNull();
      const second = users(s, { limit: 3, cursor: first.next_cursor! });
      expect(second.data.map((user) => user.name)).toEqual(["Arta Leka", "Lira Hoxha", "Granit Thaqi"]);
      const last = users(s, { limit: 3, cursor: second.next_cursor! });
      expect(last.data.map((user) => user.name)).toEqual(["Dana"]);
      expect(last.next_cursor).toBeNull();
    });

    it("reads one person in the list's shape, and refuses an unknown or malformed id", () => {
      const s = store();
      const listed = users(s, { q: "dren" }).data[0];
      expect(ok(s.getUser(DREN_ID))).toEqual(listed);
      expect(s.getUser("0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3cff")).toMatchObject({ ok: false, status: 404 });
      expect(s.getUser("not-an-id")).toMatchObject({ ok: false, status: 400, errors: [{ path: "id" }] });
    });
  });

  describe("roles of a person", () => {
    it("lets only an owner give Owner", () => {
      expect(store().setRoles(PEOPLE_ADMIN, ERA_ID, [OWNER_ROLE_ID])).toMatchObject({ ok: false, status: 403, code: "owner_only" });
    });

    it("refuses a role holding permissions the caller lacks, and says which", () => {
      expect(store().setRoles(PEOPLE_ADMIN, ERA_ID, [MEMBER_ROLE_ID, ACCOUNTANT_ROLE_ID])).toMatchObject({
        ok: false,
        status: 403,
        code: "exceeds_own_permissions",
        extensions: { permissions: ["payment.read"] },
      });
    });

    it("lets an owner give anything, and answers the roles the person now has", () => {
      const s = store();
      expect(ok(s.setRoles(STAFF, ERA_ID, [MEMBER_ROLE_ID, FINANCE_ROLE_ID]))).toEqual({ role_ids: [MEMBER_ROLE_ID, FINANCE_ROLE_ID].sort() });
      expect(users(s, { q: "morina" }).data[0]!.roles.map((role) => role.name)).toEqual(["Finance", "member"]);
      expect(named(roles(s), "Finance").members_count).toBe(1);
    });

    it("changes the roles a non-owner holds the permissions of", () => {
      const s = store();
      expect(ok(s.setRoles(PEOPLE_ADMIN, ARTA_ID, [SALES_ROLE_ID, LEAD_ROLE_ID]))).toEqual({ role_ids: [SALES_ROLE_ID, LEAD_ROLE_ID].sort() });
    });

    it("keeps the last active owner an owner", () => {
      const s = store();
      expect(s.setRoles(STAFF, STAFF.id, [MEMBER_ROLE_ID])).toMatchObject({ ok: false, status: 409, code: "last_owner" });
      expect(users(s, { q: "dana" }).data[0]!.roles.map((role) => role.name)).toEqual(["owner"]);
      // With a second owner, the first may step down.
      ok(s.setRoles(STAFF, ERA_ID, [OWNER_ROLE_ID]));
      expect(ok(s.setRoles(STAFF, STAFF.id, [MEMBER_ROLE_ID]))).toEqual({ role_ids: [MEMBER_ROLE_ID] });
    });

    it("refuses no roles, repeated roles and unknown ones", () => {
      const s = store();
      expect(s.setRoles(STAFF, ERA_ID, [])).toMatchObject({ ok: false, status: 400, errors: [{ path: "role_ids" }] });
      expect(s.setRoles(STAFF, ERA_ID, [MEMBER_ROLE_ID, MEMBER_ROLE_ID])).toMatchObject({ ok: false, status: 400, errors: [{ path: "role_ids" }] });
      expect(s.setRoles(STAFF, ERA_ID, ["not-an-id"])).toMatchObject({ ok: false, status: 400, errors: [{ path: "role_ids.0" }] });
      expect(s.setRoles(STAFF, ERA_ID, ["11111111-1111-4111-8111-111111111111"])).toMatchObject({ ok: false, status: 404 });
      expect(s.setRoles(STAFF, "11111111-1111-4111-8111-111111111111", [MEMBER_ROLE_ID])).toMatchObject({ ok: false, status: 404 });
    });
  });

  describe("deactivating", () => {
    it("never yourself", () => {
      expect(store().deactivate(STAFF, STAFF.id)).toMatchObject({ ok: false, status: 409, code: "own_account" });
    });

    it("never someone holding permissions the caller lacks", () => {
      expect(store().deactivate(PEOPLE_ADMIN, LIRA_ID)).toMatchObject({
        ok: false,
        status: 403,
        code: "person_holds_more",
        extensions: { permissions: ["payment.read"] },
      });
    });

    it("never an owner, unless the caller is one", () => {
      const s = store();
      expect(s.deactivate(PEOPLE_ADMIN, STAFF.id)).toMatchObject({ ok: false, status: 403, code: "owner_only" });
      ok(s.setRoles(STAFF, ERA_ID, [OWNER_ROLE_ID]));
      expect(s.deactivate(PEOPLE_ADMIN, ERA_ID)).toMatchObject({ ok: false, status: 403, code: "owner_only" });
      expect(ok(s.deactivate(STAFF, ERA_ID))).toBeNull();
    });

    it("deactivates someone the caller holds everything of, and again answers the same", () => {
      const s = store();
      expect(ok(s.deactivate(PEOPLE_ADMIN, DREN_ID))).toBeNull();
      expect(users(s, { q: "dren" }).data[0]!.status).toBe("deactivated");
      expect(ok(s.deactivate(PEOPLE_ADMIN, DREN_ID))).toBeNull();
      expect(named(roles(s), "Production lead").members_count).toBe(0);
    });

    it("never the last active owner", () => {
      // An owner the list doesn't show, such as one signed in from another workspace's account, is the only way to ask.
      const outsider = { ...STAFF, id: "22222222-2222-4222-8222-222222222222" };
      const s = store();
      expect(s.deactivate(outsider, STAFF.id)).toMatchObject({ ok: false, status: 409, code: "last_owner" });
      expect(users(s, { q: "dana" }).data[0]!.status).toBe("active");
    });

    it("answers 404 for someone who isn't staff here", () => {
      expect(store().deactivate(STAFF, "11111111-1111-4111-8111-111111111111")).toMatchObject({ ok: false, status: 404 });
    });
  });

  describe("reactivating", () => {
    it("brings someone back, keeping their roles and skills, and again answers the same", () => {
      const s = store();
      expect(ok(s.reactivate(STAFF, GRANIT_ID))).toBeNull();
      const granit = users(s, { q: "granit" }).data[0]!;
      expect(granit).toMatchObject({ status: "active", roles: [{ name: "member" }] });
      expect(granit.skills.map((skill) => skill.name)).toEqual(["Casting", "Final QC"]);
      expect(ok(s.reactivate(STAFF, GRANIT_ID))).toBeNull();
    });

    it("follows the same rules as deactivating", () => {
      const s = store();
      ok(s.deactivate(STAFF, LIRA_ID));
      expect(s.reactivate(PEOPLE_ADMIN, LIRA_ID)).toMatchObject({ ok: false, status: 403, code: "person_holds_more" });
    });
  });

  describe("skills of a person", () => {
    it("lists what someone holds, by skill name", () => {
      expect(ok(store().userSkills(DREN_ID)).data).toEqual([
        { skill: { id: CASTING_SKILL_ID, name: "Casting" }, expires_on: "2027-03-03", expired: false, archived: false },
        { skill: { id: FINAL_QC_SKILL_ID, name: "Final QC" }, expires_on: null, expired: false, archived: false },
        { skill: { id: POLISHING_SKILL_ID, name: "Polishing" }, expires_on: "2026-12-04", expired: false, archived: false },
      ]);
      expect(store().userSkills("11111111-1111-4111-8111-111111111111")).toMatchObject({ ok: false, status: 404 });
    });

    it("never changes your own, an owner included", () => {
      expect(store().setUserSkills(STAFF, STAFF.id, [])).toMatchObject({ ok: false, status: 403, code: "own_skills" });
    });

    it("refuses a new last day before today", () => {
      const s = store();
      const kept = held(s, ERA_ID);
      const answer = s.setUserSkills(STAFF, ERA_ID, [...kept, { skill_id: ASSEMBLY_SKILL_ID, expires_on: "2026-11-27" }]);
      // Named by its place in the request and by its skill, as erp-api does.
      expect(answer).toMatchObject({
        ok: false,
        status: 400,
        code: "expires_in_past",
        errors: [{ path: `skills.${kept.length}.expires_on` }],
        extensions: { skill_id: ASSEMBLY_SKILL_ID },
      });
      // Nothing changed.
      expect(ok(s.userSkills(ERA_ID)).data.map((skill) => skill.skill.name)).toEqual(["Casting", "Final QC", "Plating", "Polishing"]);
      // Today itself is allowed.
      const today = s.setUserSkills(STAFF, ERA_ID, [...held(s, ERA_ID), { skill_id: ASSEMBLY_SKILL_ID, expires_on: "2026-11-28" }]);
      expect(ok(today).data.find((skill) => skill.skill.name === "Assembly")).toMatchObject({ expires_on: "2026-11-28", expired: false });
    });

    it("keeps a skill whose last day has passed when it is sent back unchanged", () => {
      const s = store();
      const answer = ok(s.setUserSkills(STAFF, BEKIM_ID, held(s, BEKIM_ID)));
      expect(answer.data.find((skill) => skill.skill.name === "Final QC")).toMatchObject({ expires_on: "2026-11-25", expired: true });
      // Moving that day into the past again is a change, so it's refused.
      const moved = held(s, BEKIM_ID).map((skill) => (skill.skill_id === FINAL_QC_SKILL_ID ? { ...skill, expires_on: "2026-11-26" } : skill));
      expect(s.setUserSkills(STAFF, BEKIM_ID, moved)).toMatchObject({ ok: false, status: 400, code: "expires_in_past" });
    });

    it("takes every skill away with an empty list", () => {
      const s = store();
      expect(ok(s.setUserSkills(STAFF, ERA_ID, [])).data).toEqual([]);
    });

    it("refuses giving an archived skill, as a plain 400, but keeps one already held", () => {
      const s = store();
      const refused = s.setUserSkills(STAFF, ERA_ID, [{ skill_id: ENGRAVING_SKILL_ID, expires_on: null }]);
      expect(refused).toMatchObject({ ok: false, status: 400, detail: "Only skills in the catalogue that are not archived can be given" });
      expect(refused).not.toHaveProperty("code");
      expect(ok(s.setUserSkills(STAFF, BEKIM_ID, held(s, BEKIM_ID))).data.map((skill) => skill.skill.name)).toContain("Engraving");
    });

    it("refuses repeats, bad ids and bad days", () => {
      const s = store();
      const twice = [
        { skill_id: CASTING_SKILL_ID, expires_on: null },
        { skill_id: CASTING_SKILL_ID, expires_on: null },
      ];
      expect(s.setUserSkills(STAFF, ERA_ID, twice)).toMatchObject({ ok: false, status: 400, errors: [{ path: "skills" }] });
      expect(s.setUserSkills(STAFF, ERA_ID, [{ skill_id: "nope", expires_on: null }])).toMatchObject({ ok: false, status: 400, errors: [{ path: "skills.0.skill_id" }] });
      expect(s.setUserSkills(STAFF, ERA_ID, [{ skill_id: CASTING_SKILL_ID, expires_on: "3 Mar" }])).toMatchObject({ ok: false, status: 400, errors: [{ path: "skills.0.expires_on" }] });
      expect(s.setUserSkills(STAFF, "11111111-1111-4111-8111-111111111111", [])).toMatchObject({ ok: false, status: 404 });
    });
  });

  describe("invitations", () => {
    it("lists the waiting and the expired, newest first", () => {
      const s = store();
      const page = invitations(s);
      expect(emailsOf(page)).toEqual([INVITED_EMAILS.failed, INVITED_EMAILS.sent, INVITED_EMAILS.endsToday, INVITED_EMAILS.expired]);
      expect(page.data.map((invitation) => invitation.status)).toEqual(["waiting", "waiting", "waiting", "expired"]);
      expect(page.data.map((invitation) => invitation.email_status)).toEqual(["failed", "sent", "sent", "sent"]);
      expect(page.data[0]).toMatchObject({ role: { id: LEAD_ROLE_ID, name: "Production lead" }, invited_by: { id: STAFF.id, name: "Dana" } });
      expect(page.data[2]).toMatchObject({ role: { name: "member" }, invited_by: { id: DREN_ID, name: "Dren Krasniqi" }, expires_at: "2026-11-28T23:59:59.000Z" });
      expect(emailsOf(invitations(s, { status: "waiting" }))).toHaveLength(3);
      expect(emailsOf(invitations(s, { status: "expired" }))).toEqual([INVITED_EMAILS.expired]);
    });

    it("refuses an unknown status and an unknown key", () => {
      const s = store();
      expect(s.listInvitations({ status: "old" })).toMatchObject({ ok: false, status: 400, errors: [{ path: "status" }] });
      expect(s.listInvitations({ q: "mira" })).toMatchObject({ ok: false, status: 400, errors: [{ path: "q" }] });
    });

    it("invites by email and role, for 7 days, and lists it first", () => {
      const s = store();
      const sent = ok(s.invite(PEOPLE_ADMIN, { email: "New.Person@Demo.example.test", role_id: SALES_ROLE_ID }));
      expect(sent).toMatchObject({
        email: "new.person@demo.example.test",
        role: { id: SALES_ROLE_ID, name: "Sales desk" },
        invited_by: { id: PEOPLE_ADMIN.id, name: "Petra" },
        status: "waiting",
        email_status: "sent",
        expires_at: new Date(NOW + 7 * 86_400_000).toISOString(),
      });
      expect(invitations(s).data[0]!.id).toBe(sent.id);
      expect(named(roles(s), "Sales desk").invitations_count).toBe(2);
    });

    it("says whether the email went out, as a test sets it", () => {
      const s = store();
      s.setInvitationEmail("failed");
      expect(ok(s.invite(STAFF, { email: "a@demo.example.test", role_id: MEMBER_ROLE_ID })).email_status).toBe("failed");
      s.setInvitationEmail(null);
      expect(ok(s.invite(STAFF, { email: "b@demo.example.test", role_id: MEMBER_ROLE_ID })).email_status).toBeNull();
    });

    it("refuses an email that is staff, with who they are", () => {
      const s = store();
      expect(s.invite(STAFF, { email: "era@demo.example.test", role_id: MEMBER_ROLE_ID })).toMatchObject({
        ok: false,
        status: 409,
        code: "email_is_staff",
        extensions: { user: { id: ERA_ID, name: "Era Morina", status: "active" } },
      });
      expect(s.invite(STAFF, { email: "GRANIT@demo.example.test", role_id: MEMBER_ROLE_ID })).toMatchObject({
        code: "email_is_staff",
        extensions: { user: { id: GRANIT_ID, name: "Granit Thaqi", status: "deactivated" } },
      });
      // Staff with an account but not in the list of people count too.
      expect(s.invite(STAFF, { email: PEOPLE_ADMIN.email, role_id: MEMBER_ROLE_ID })).toMatchObject({ code: "email_is_staff" });
    });

    it("refuses a partner or customer person's email", () => {
      const s = store();
      for (const user of [PARTNER, CUSTOMER]) {
        expect(s.invite(STAFF, { email: user.email, role_id: MEMBER_ROLE_ID })).toMatchObject({ ok: false, status: 409, code: "email_is_other_kind" });
      }
    });

    it("refuses what the caller may not give", () => {
      const s = store();
      expect(s.invite(PEOPLE_ADMIN, { email: "c@demo.example.test", role_id: OWNER_ROLE_ID })).toMatchObject({ status: 403, code: "owner_only" });
      expect(s.invite(PEOPLE_ADMIN, { email: "c@demo.example.test", role_id: FINANCE_ROLE_ID })).toMatchObject({
        status: 403,
        code: "exceeds_own_permissions",
        extensions: { permissions: expect.arrayContaining(["payment.read", "payment.refund"]) as string[] },
      });
      // Replacing a waiting invitation for a role the caller can't give is refused too.
      ok(s.invite(STAFF, { email: "d@demo.example.test", role_id: FINANCE_ROLE_ID }));
      expect(s.invite(PEOPLE_ADMIN, { email: "d@demo.example.test", role_id: SALES_ROLE_ID })).toMatchObject({ status: 403, code: "exceeds_own_permissions" });
    });

    it("refuses a bad email, a bad role id and a role that isn't there", () => {
      const s = store();
      expect(s.invite(STAFF, { email: "not an email", role_id: MEMBER_ROLE_ID })).toMatchObject({ ok: false, status: 400, errors: [{ path: "email" }] });
      expect(s.invite(STAFF, { email: "e@demo.example.test", role_id: "x" })).toMatchObject({ ok: false, status: 400, errors: [{ path: "role_id" }] });
      expect(s.invite(STAFF, { email: "e@demo.example.test", role_id: "11111111-1111-4111-8111-111111111111" })).toMatchObject({ ok: false, status: 404 });
    });

    it("replaces the waiting invitation for the same email: one row per email", () => {
      const s = store();
      const before = invitations(s);
      const again = ok(s.invite(STAFF, { email: INVITED_EMAILS.sent.toUpperCase(), role_id: SALES_ROLE_ID }));
      const after = invitations(s);
      expect(after.data).toHaveLength(before.data.length);
      expect(after.data.filter((invitation) => invitation.email === INVITED_EMAILS.sent)).toEqual([again]);
      expect(again.id).not.toBe(before.data[1]!.id);
      expect(after.data[0]!.id).toBe(again.id);
      // The old one no longer counts as waiting.
      expect(named(roles(s), "Sales desk").invitations_count).toBe(1);
    });

    it("invites an email whose invitation expired, and lists the new one as waiting", () => {
      const s = store();
      ok(s.invite(STAFF, { email: INVITED_EMAILS.expired, role_id: MEMBER_ROLE_ID }));
      expect(emailsOf(invitations(s, { status: "expired" }))).toEqual([]);
      expect(emailsOf(invitations(s, { status: "waiting" }))).toContain(INVITED_EMAILS.expired);
    });

    it("replays an answer for the same key and body, and refuses the same key with another body", () => {
      const s = store();
      const body = { email: "f@demo.example.test", role_id: MEMBER_ROLE_ID };
      const first = ok(s.invite(STAFF, body, "key-1"));
      expect(ok(s.invite(STAFF, body, "key-1"))).toEqual(first);
      expect(invitations(s).data.filter((invitation) => invitation.email === body.email)).toHaveLength(1);
      expect(s.invite(STAFF, { ...body, role_id: SALES_ROLE_ID }, "key-1")).toMatchObject({ ok: false, status: 409, code: "idempotency_key_reused" });
    });

    it("cancels an invitation, and cancelling again still answers 204", () => {
      const s = store();
      const sent = invitations(s).data[1]!;
      expect(ok(s.cancelInvitation(STAFF, sent.id))).toBeNull();
      expect(emailsOf(invitations(s))).not.toContain(sent.email);
      expect(ok(s.cancelInvitation(STAFF, sent.id))).toBeNull();
      expect(named(roles(s), "Sales desk").invitations_count).toBe(0);
      expect(s.cancelInvitation(STAFF, "11111111-1111-4111-8111-111111111111")).toMatchObject({ ok: false, status: 404 });
    });

    it("takes the role back, so the role rules apply to cancelling", () => {
      const s = store();
      const finance = ok(s.invite(STAFF, { email: "g@demo.example.test", role_id: FINANCE_ROLE_ID }));
      expect(s.cancelInvitation(PEOPLE_ADMIN, finance.id)).toMatchObject({ ok: false, status: 403, code: "exceeds_own_permissions" });
      // Even once it's cancelled, so the refusal doesn't depend on its state.
      ok(s.cancelInvitation(STAFF, finance.id));
      expect(s.cancelInvitation(PEOPLE_ADMIN, finance.id)).toMatchObject({ ok: false, status: 403 });
    });
  });

  describe("roles and permissions", () => {
    it("lists the system roles in lower case and the custom ones, by name", () => {
      const list = roles(store());
      expect(list.map((role) => role.name)).toEqual(["accountant", "Finance", "member", "owner", "Production lead", "Sales desk"]);
      expect(list.filter((role) => role.is_system).map((role) => role.name)).toEqual(["accountant", "member", "owner"]);
      expect(named(list, "owner").permissions).toHaveLength(40);
      expect(named(list, "member").permissions).toHaveLength(15);
      expect(named(list, "accountant").permissions).toEqual(["payment.read", "report.export", "report.read"]);
      expect(named(list, "Production lead").permissions).toHaveLength(16);
      expect(named(list, "Sales desk").permissions).toHaveLength(11);
      expect(named(list, "Finance").permissions).toHaveLength(9);
    });

    it("counts active people and waiting invitations", () => {
      const list = roles(store());
      const counts = Object.fromEntries(list.map((role) => [role.name, [role.members_count, role.invitations_count]]));
      expect(counts).toEqual({
        owner: [1, 0],
        // Era and Bekim; Granit is deactivated. Valon's invitation, not the expired one.
        member: [2, 1],
        accountant: [1, 0],
        "Production lead": [1, 1],
        // Bekim and Arta; ilir waits, the expired one doesn't count.
        "Sales desk": [2, 1],
        Finance: [0, 0],
      });
    });

    it("describes the 40 permissions in 12 areas, Settings first", () => {
      const { data } = ok(store().permissions());
      expect(data).toHaveLength(40);
      expect(data).toEqual(PERMISSION_CATALOGUE);
      expect(data[0]).toMatchObject({ key: "settings.read", area: { key: "settings", name: "Settings" } });
      expect(new Set(data.map((permission) => permission.area.key)).size).toBe(12);
      expect(data.find((permission) => permission.key === "user.invite")).toMatchObject({ requires: ["user.read", "role.read"], sensitive: false });
      // Every role's permissions are in the catalogue.
      const known = new Set(data.map((permission) => permission.key));
      for (const role of roles(store())) expect(role.permissions.every((key) => known.has(key))).toBe(true);
    });
  });

  describe("skills", () => {
    it("lists them by name, leaving the archived one out", () => {
      const list = skills(store());
      expect(list.map((skill) => skill.name)).toEqual(["Assembly", "Casting", "Final QC", "Plating", "Polishing", "Printing", "Resin handling"]);
      expect(skills(store(), true).map((skill) => skill.name)).toContain("Engraving");
      expect(skills(store(), true).find((skill) => skill.name === "Engraving")).toMatchObject({ archived: true, holders_count: 2, required_by: [] });
    });

    it("counts only active people holding a skill on or after today", () => {
      const list = skills(store());
      // Dren, Bekim, Era and Arta; Granit is deactivated. Bekim's runs out in 20 days.
      expect(named(list, "Casting")).toMatchObject({ holders_count: 4, expiring_soon_count: 1, expired_count: 0 });
      // Dren and Era hold it; Bekim's last day has passed.
      expect(named(list, "Final QC")).toMatchObject({ holders_count: 2, expiring_soon_count: 0, expired_count: 1 });
      expect(named(list, "Polishing")).toMatchObject({ holders_count: 3, expiring_soon_count: 1, expired_count: 0 });
      expect(named(list, "Assembly")).toMatchObject({ holders_count: 0, expiring_soon_count: 0, expired_count: 0 });
    });

    it("says which steps require each skill", () => {
      const list = skills(store());
      expect(named(list, "Casting").required_by).toMatchObject([{ workflow: { name: "Cast metal parts" }, step: { name: "Casting" } }]);
      expect(named(list, "Assembly").required_by).toMatchObject([{ workflow: { name: "Assemblies" }, step: { name: "Assembly" } }]);
      expect(named(list, "Printing").required_by.map((use) => `${use.step.name} · ${use.workflow.name}`)).toEqual([
        "Print pattern · Cast metal parts",
        "Print · Printed parts",
      ]);
      expect(named(list, "Resin handling").required_by).toEqual([]);
    });

    it("moves the counts when someone's skills change", () => {
      const s = store();
      ok(s.setUserSkills(STAFF, LIRA_ID, [{ skill_id: ASSEMBLY_SKILL_ID, expires_on: null }]));
      expect(named(skills(s), "Assembly").holders_count).toBe(1);
      ok(s.deactivate(STAFF, LIRA_ID));
      expect(named(skills(s), "Assembly").holders_count).toBe(0);
    });

    it("reads include_archived as erp-api does", () => {
      const s = store();
      expect(s.skillsQuery({ include_archived: "true" })).toEqual({ ok: true, body: { includeArchived: true } });
      expect(s.skillsQuery({})).toEqual({ ok: true, body: { includeArchived: false } });
      expect(s.skillsQuery({ include_archived: "yes" })).toMatchObject({ ok: false, status: 400, errors: [{ path: "include_archived" }] });
      expect(s.skillsQuery({ q: "x" })).toMatchObject({ ok: false, status: 400, errors: [{ path: "q" }] });
    });
  });
});
